import type { PoolClient } from 'pg';
import { ME, type Actor } from '@ew/shared/contracts';
import { ident, kyselyOn, tenantSchema, type Query, type TenantDatabase } from '@ew/platform/tenancy';
import { currencyExponent, DomainError, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { noSuchField, type ObjectModel } from '../domain/object-model';
import type { ColumnSpec } from '../domain/storage';
import { decodeValues, encodeValues, type FieldValue } from '../domain/values';

export interface RecordContext {
  readonly tenantId: string;
  readonly actor: Actor;
}

export interface RecordJson {
  readonly id: string;
  readonly object: string;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly createdBy: Actor;
  readonly updatedBy: Actor;
  readonly values: Record<string, FieldValue>;
}

export type FilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'notContains' | 'in' | 'notIn' | 'isNull';

/** Field types whose values cannot be compared, grouped or sorted, only be there or not. */
const UNCOMPARED: ReadonlySet<string> = new Set(['json', 'file', 'image']);

/** Field types that search looks in. */
const SEARCHABLE: ReadonlySet<string> = new Set(['text', 'longText', 'email', 'phone', 'url']);

/** The field that names a record. */
const titleKey = (m: ObjectModel): string | undefined => m.object.titleField ?? m.fields.find((f) => f.type === 'text')?.key;

interface Condition {
  readonly field: string;
  readonly op: FilterOp;
  readonly value?: unknown;
}
/** Holds when it, or any of `or`, does. */
export interface RecordFilter extends Condition {
  readonly or?: readonly Condition[] | undefined;
}

export interface ListQuery {
  /** All of them must hold. */
  readonly filter?: readonly RecordFilter[];
  /** Words that must each appear in one of the record's text fields, or in the name of a record of `searchLinks` (any case). */
  readonly search?: string;
  /** Links whose records are searched by name too, with what the caller may read there. */
  readonly searchLinks?: readonly (SearchPlace & { readonly field: string })[];
  readonly sort?: readonly { field: string; direction: 'asc' | 'desc' }[];
  readonly limit?: number;
  /** Opaque cursor from a previous page. */
  readonly after?: string;
  /**
   * Limit to records the caller may read when they may not read them all: records owned by
   * `ownedBy` (created by that user, or by an agent for them) and the records in `ids`.
   */
  readonly restrict?: { readonly ownedBy?: string; readonly ids: readonly string[] };
}

/** Where to search, with what the caller may read there. */
export interface SearchPlace {
  readonly model: ObjectModel;
  readonly restrict?: ListQuery['restrict'];
}
/** A record that a search over several objects found. */
export interface SearchHit {
  readonly object: string;
  readonly id: string;
  readonly title: string;
  /** Where the words are, when they are not in its title. */
  readonly found?: { readonly label: string; readonly text: string };
}

/** A number or money total over records, as `aggregate` returns it. */
export type AggregateValue = number | string | { amount: string; currency: string } | null;
export interface AggregateQuery {
  readonly measure: 'count' | 'sum';
  readonly field?: string;
  readonly filter: ListQuery['filter'];
  readonly exclude?: string;
}

/** Reads made inside a write's transaction, after its row locks (a transition re-checking its guard). */
export interface TxReader {
  aggregate(m: ObjectModel, a: AggregateQuery): Promise<AggregateValue>;
  groups(m: ObjectModel, q: GroupQuery): Promise<GroupRow[]>;
}

/**
 * Checks and numbers that must happen inside a write's own transaction (ADR 0021):
 * - parents: the record is part of these; each is read under a share lock and the write is refused
 *   when its `field` holds one of `blocked` (a locked state);
 * - verify: runs after the record's row lock, before the write, and throws to refuse it;
 * - sequences: fields given the next number of a gap-free counter;
 * - saved: runs once the record is written, with its id, for rows that belong to it (its files).
 */
export interface WriteGuards {
  readonly parents?: readonly {
    readonly model: ObjectModel;
    readonly id: string;
    readonly field: string;
    readonly blocked: readonly string[];
    readonly message: string;
  }[];
  readonly verify?: (tx: TxReader) => Promise<void>;
  readonly saved?: (q: Query, recordId: string) => Promise<void>;
  readonly sequences?: readonly {
    readonly field: string;
    /** Counter name: the field's component id. */
    readonly counter: string;
    /** The pattern rendered without its number: one counter per prefix. */
    readonly prefix: string;
    readonly render: (n: number) => string;
  }[];
}

/**
 * A field of the queried object, or of the record one of its relations points to ("entry.date":
 * through the relation `entry`, the field `date` of its target). One level deep.
 */
export interface FieldPath {
  readonly field: string;
  readonly via?: { readonly relation: string; readonly model: ObjectModel };
}

/**
 * Totals of an object's records, grouped (report queries). Filters may use fields of related records;
 * a related record the caller may not read takes its row out, so totals reveal nothing more than the
 * person could open.
 */
/** How a date or date-time key is grouped: its start of day, week (Monday), month, quarter or year, or its weekday (1 Monday to 7 Sunday) or hour (0 to 23). */
export type GroupBucket = 'day' | 'week' | 'month' | 'quarter' | 'year' | 'weekday' | 'hour';

/** A grouping key: a field (or relation.field), optionally bucketed. */
export interface GroupKey extends FieldPath {
  readonly bucket?: GroupBucket;
}

/** One measure of a group: a count, or an aggregate of a field of the object, over the records that pass its filter. */
export interface GroupMeasure {
  readonly name: string;
  readonly op: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'countDistinct';
  readonly field?: string;
  readonly filter?: readonly (FieldPath & { readonly op: FilterOp; readonly value?: unknown })[];
}

export interface GroupQuery {
  readonly groupBy: readonly GroupKey[];
  /** Sums of fields (a measure with op sum each). */
  readonly sums: readonly { readonly name: string; readonly field: string }[];
  /** Any other measures, after the sums. */
  readonly measures?: readonly GroupMeasure[];
  /** The time zone date-time buckets are taken in (the workspace's). Default UTC. */
  readonly timeZone?: string;
  /** Order by a measure instead of by the keys. */
  readonly orderBy?: { readonly measure: string; readonly direction: 'asc' | 'desc' };
  /** Keep only the first rows (after ordering); more groups than this is not an error. */
  readonly top?: number;
  /** One with `or` compares fields of the object itself. */
  readonly filter: readonly (FieldPath & RecordFilter)[];
  readonly restrict?: ListQuery['restrict'];
  /** Read restrictions on related objects, by relation field. */
  readonly relatedRestrict?: Readonly<Record<string, NonNullable<ListQuery['restrict']>>>;
  readonly limit?: number;
  /** Leave out one record (the one a rule checks). */
  readonly exclude?: string;
  /**
   * Money in the base currency (ADR 0026): converted fields add up their base amounts, other money
   * is converted at the rate of `date` (or the day the record was created). A missing rate stops
   * the query with the pair and the day.
   */
  readonly inBase?: { readonly currency: string; readonly date?: FieldPath };
}

export interface GroupRow {
  readonly keys: readonly unknown[];
  /** Exact values of the sums and measures as decimal text (null over nothing), with the currency of money ones. */
  readonly sums: Readonly<Record<string, string | null>>;
  readonly currencies: Readonly<Record<string, string | null>>;
  readonly count: number;
}

/** A move along a status flow that was decided on. */
export interface StatusChange {
  readonly field: string;
  readonly event: string;
  readonly from: string;
  readonly to: string;
}
interface TrailEntry {
  readonly action: 'create' | 'update' | 'delete' | 'restore';
  readonly id: string;
  readonly before: RecordJson | null;
  readonly after: RecordJson | null;
  readonly transition?: StatusChange;
}
/** One record's part of a save of many, by the version the caller read. */
export interface RecordSave {
  readonly id: string;
  readonly version: number;
  readonly values?: Record<string, unknown>;
  readonly move?: StatusChange;
  readonly guards?: WriteGuards | undefined;
}

/**
 * Records of metadata-defined objects. Every operation runs in one transaction as the runtime role
 * with the tenant set (row-level security), writes the audit trail, and appends an event to the
 * outbox in the same transaction. Updates and deletes need the version the caller read.
 */
export class RecordRepository {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock = systemClock,
  ) {}

  private table(ctx: RecordContext, m: ObjectModel): string {
    return `${ident(tenantSchema(ctx.tenantId))}.${ident(m.table.table)}`;
  }

  /** What a field is ordered by when that is not its value: a choice by its place among them, a link by the record's name. */
  private placeOf(ctx: RecordContext, m: ObjectModel, c: ColumnSpec, params: unknown[]): readonly [expr: string, type: string] | undefined {
    const f = m.fields.find((x) => x.key === c.field);
    if ((f?.type === 'select' || f?.type === 'status') && f.options && f.options.length > 0) {
      params.push(f.options.map((o) => o.id));
      return [`array_position($${String(params.length)}::text[], ${ident(c.column)}::text)`, 'integer'];
    }
    const name = m.names?.get(c.field);
    if (!name) return undefined;
    const target = `${ident(tenantSchema(ctx.tenantId))}.${ident(name.table)}`;
    return [
      `(SELECT linked.${ident(name.column)} FROM ${target} AS linked WHERE linked.id = ${this.table(ctx, m)}.${ident(c.column)})`,
      'text',
    ];
  }

  private toJson(m: ObjectModel, row: Record<string, unknown>): RecordJson {
    return {
      id: String(row['id']),
      object: m.object.key,
      version: Number(row['version']),
      createdAt: new Date(String(row['created_at'])).toISOString(),
      updatedAt: new Date(String(row['updated_at'])).toISOString(),
      createdBy: row['created_by'] as Actor,
      updatedBy: row['updated_by'] as Actor,
      values: decodeValues(m.fields, m.table.columns, row),
    };
  }

  /** People written on records must belong to the workspace, as links must point at a record. */
  private async members(c: PoolClient, ctx: RecordContext, m: ObjectModel, ...rows: Readonly<Record<string, unknown>>[]): Promise<void> {
    const people = m.fields.flatMap((f) => {
      const column = f.type === 'person' ? m.table.columns.find((x) => x.field === f.key)?.column : undefined;
      return column === undefined ? [] : [{ f, column }];
    });
    const named = rows.flatMap((cols) =>
      people.flatMap(({ f, column }) => {
        const id = cols[column];
        return typeof id === 'string' ? [{ f, id }] : [];
      }),
    );
    if (named.length === 0) return;
    const { rows: found } = await c.query<{ user_id: string }>(
      'SELECT user_id FROM ew.memberships WHERE tenant_id = $1 AND user_id = ANY($2::uuid[])',
      [ctx.tenantId, [...new Set(named.map((x) => x.id))]],
    );
    const known = new Set(found.map((r) => r.user_id));
    const missing = named.find((x) => !known.has(x.id));
    if (missing)
      throw new DomainError('VALIDATION_FAILED', `${missing.f.label}: choose someone of this workspace`, {
        fields: { [missing.f.key]: 'must be someone of this workspace' },
      });
  }

  /** Run a write's guards on its connection; returns the numbers given to sequence fields. */
  private async guard(c: PoolClient, ctx: RecordContext, g: WriteGuards | undefined): Promise<Record<string, string>> {
    if (!g) return {};
    for (const p of g.parents ?? []) {
      const col = p.model.table.columns.find((x) => x.field === p.field);
      if (!col) continue;
      const row = (
        await c.query<{ s: unknown }>(
          `SELECT ${ident(col.column)} AS s FROM ${this.table(ctx, p.model)} WHERE id = $1 AND deleted_at IS NULL FOR NO KEY UPDATE`,
          [p.id],
        )
      ).rows[0];
      if (row && typeof row.s === 'string' && p.blocked.includes(row.s)) throw new DomainError('CONFLICT', p.message, { parent: p.id });
    }
    if (g.verify) await g.verify({ aggregate: (m, a) => this.aggregateOn(c, ctx, m, a), groups: (m, q) => this.groupsOn(c, ctx, m, q) });
    const numbers: Record<string, string> = {};
    for (const q of g.sequences ?? []) {
      const r = await c.query<{ last: string }>(
        `INSERT INTO ew.sequences (tenant_id, field, prefix, last) VALUES ($1, $2, $3, 1)
         ON CONFLICT (tenant_id, field, prefix) DO UPDATE SET last = ew.sequences.last + 1 RETURNING last`,
        [ctx.tenantId, q.counter, q.prefix],
      );
      numbers[q.field] = q.render(Number(r.rows[0]?.last ?? 1));
    }
    return numbers;
  }

  private trail(
    c: PoolClient,
    ctx: RecordContext,
    m: ObjectModel,
    action: TrailEntry['action'],
    id: string,
    before: RecordJson | null,
    after: RecordJson | null,
    transition?: StatusChange,
  ): Promise<void> {
    return this.trailAll(c, ctx, m, [{ action, id, before, after, ...(transition ? { transition } : {}) }]);
  }

  /** The history of written records and the events that tell of them: two statements, however many there are. */
  private async trailAll(c: PoolClient, ctx: RecordContext, m: ObjectModel, entries: readonly TrailEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const at = this.clock.now().toISOString();
    const actor = JSON.stringify(ctx.actor);
    const held = (r: RecordJson | null): string | null => (r === null ? null : JSON.stringify(r.values));
    await c.query(
      `INSERT INTO ew.audit_log (id, tenant_id, at, actor, object, record_id, action, before, after)
       SELECT entry, $1, $2, $3, $4, record, did, was::jsonb, now::jsonb
         FROM unnest($5::uuid[], $6::uuid[], $7::text[], $8::text[], $9::text[]) AS x (entry, record, did, was, now)`,
      [
        ctx.tenantId,
        at,
        actor,
        m.object.key,
        entries.map(() => uuidv7()),
        entries.map((e) => e.id),
        entries.map((e) => e.action),
        entries.map((e) => held(e.before)),
        entries.map((e) => held(e.after)),
      ],
    );
    if (this.db.holdsEvents(ctx.tenantId)) return;
    await c.query(
      `INSERT INTO ew.outbox (id, tenant_id, type, version, occurred_at, actor, payload)
       SELECT event, $1, kind, 1, $2, $3, told::jsonb FROM unnest($4::uuid[], $5::text[], $6::text[]) AS x (event, kind, told)`,
      [
        ctx.tenantId,
        at,
        actor,
        entries.map(() => uuidv7()),
        entries.map((e) =>
          e.transition
            ? 'record.transitioned'
            : { create: 'record.created', update: 'record.updated', delete: 'record.deleted', restore: 'record.restored' }[e.action],
        ),
        entries.map((e) =>
          JSON.stringify({
            object: m.object.key,
            id: e.id,
            before: e.before?.values ?? null,
            after: e.after?.values ?? null,
            ...(e.transition ? { transition: e.transition } : {}),
          }),
        ),
      ],
    );
  }

  private mapDbError(e: unknown, m: ObjectModel): never {
    const code = typeof e === 'object' && e !== null ? (e as { code?: string }).code : undefined;
    if (code === '23505') {
      const constraint = (e as { constraint?: string }).constraint ?? '';
      if (constraint.endsWith('_pkey')) throw new DomainError('CONFLICT', 'A record with this id already exists', { reason: 'id' });
      const column = m.table.columns.find((c) => c.unique && constraint === `uq_${m.table.table}_${c.column}`.slice(0, 63));
      const f = m.fields.find((x) => x.key === column?.field);
      const one = m.object.labelSingular.toLowerCase();
      throw new DomainError(
        'CONFLICT',
        `Another ${one} already has this ${f ? f.label.toLowerCase() : 'value'}`,
        f ? { field: f.key } : {},
      );
    }
    if (code === '23503') throw new DomainError('VALIDATION_FAILED', 'A related record does not exist');
    throw e;
  }

  /**
   * Create a record. A caller may choose the id (a UUID) to make creation idempotent: a second
   * create with the same id fails with CONFLICT and changes nothing.
   */
  async create(
    ctx: RecordContext,
    m: ObjectModel,
    input: Record<string, unknown>,
    opts: { readonly id?: string; readonly guards?: WriteGuards } = {},
  ): Promise<RecordJson> {
    // Values are checked before the transaction; numbers are added inside it.
    encodeValues(m.fields, m.table.columns, input, false);
    const id = opts.id ?? uuidv7();
    const actor = JSON.stringify(ctx.actor);
    return this.db
      .withTenant(ctx.tenantId, async (c) => {
        const numbers = await this.guard(c, ctx, opts.guards);
        const cols = encodeValues(m.fields, m.table.columns, { ...input, ...numbers }, false);
        await this.members(c, ctx, m, cols);
        const names = Object.keys(cols);
        const params: unknown[] = [id, ctx.tenantId, actor, actor, ...names.map((n) => cols[n])];
        const sql = `INSERT INTO ${this.table(ctx, m)} (id, tenant_id, created_by, updated_by${names.map((n) => `, ${ident(n)}`).join('')})
          VALUES ($1, $2, $3, $4${names.map((_, i) => `, $${i + 5}`).join('')}) RETURNING *`;
        const row = (await c.query<Record<string, unknown>>(sql, params)).rows[0];
        if (!row) throw new DomainError('INTERNAL', 'insert returned no row');
        const rec = this.toJson(m, row);
        await opts.guards?.saved?.(kyselyOn(c), id);
        await this.trail(c, ctx, m, 'create', id, null, rec);
        return rec;
      })
      .catch((e: unknown) => this.mapDbError(e, m));
  }

  /**
   * Create many records in one transaction (an import): all of them, with their audit entries and
   * events, or none. Each row may carry its own guards (parent locks, numbers).
   */
  async createMany(
    ctx: RecordContext,
    m: ObjectModel,
    rows: readonly { readonly values: Record<string, unknown>; readonly guards?: WriteGuards }[],
  ): Promise<RecordJson[]> {
    if (rows.length > 5000) throw new DomainError('VALIDATION_FAILED', 'Import at most 5,000 records at a time');
    for (const r of rows) encodeValues(m.fields, m.table.columns, r.values, false);
    const actor = JSON.stringify(ctx.actor);
    return this.db
      .withTenant(ctx.tenantId, async (c) => {
        const out: RecordJson[] = [];
        for (const r of rows) {
          const numbers = await this.guard(c, ctx, r.guards);
          const cols = encodeValues(m.fields, m.table.columns, { ...r.values, ...numbers }, false);
          await this.members(c, ctx, m, cols);
          const names = Object.keys(cols);
          const id = uuidv7();
          const row = (
            await c.query<Record<string, unknown>>(
              `INSERT INTO ${this.table(ctx, m)} (id, tenant_id, created_by, updated_by${names.map((n) => `, ${ident(n)}`).join('')})
               VALUES ($1, $2, $3, $4${names.map((_, i) => `, $${i + 5}`).join('')}) RETURNING *`,
              [id, ctx.tenantId, actor, actor, ...names.map((n) => cols[n])],
            )
          ).rows[0];
          if (!row) throw new DomainError('INTERNAL', 'insert returned no row');
          const rec = this.toJson(m, row);
          await this.trail(c, ctx, m, 'create', id, null, rec);
          out.push(rec);
        }
        return out;
      })
      .catch((e: unknown) => this.mapDbError(e, m));
  }

  async get(ctx: RecordContext, m: ObjectModel, id: string): Promise<RecordJson | undefined> {
    return this.one(ctx, m, id, '');
  }

  /** A record that nobody else changes until the transaction this is part of ends. */
  async hold(ctx: RecordContext, m: ObjectModel, id: string): Promise<RecordJson | undefined> {
    return this.one(ctx, m, id, ' FOR NO KEY UPDATE');
  }

  private async one(ctx: RecordContext, m: ObjectModel, id: string, lock: string): Promise<RecordJson | undefined> {
    const sql = `SELECT * FROM ${this.table(ctx, m)} WHERE id = $1 AND deleted_at IS NULL${lock}`;
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const row = (await c.query<Record<string, unknown>>(sql, [id])).rows[0];
      return row ? this.toJson(m, row) : undefined;
    });
  }

  async update(
    ctx: RecordContext,
    m: ObjectModel,
    id: string,
    expectedVersion: number,
    input: Record<string, unknown>,
    guards?: WriteGuards,
  ): Promise<RecordJson> {
    const cols = encodeValues(m.fields, m.table.columns, input, true);
    const names = Object.keys(cols);
    return this.db
      .withTenant(ctx.tenantId, async (c) => {
        const beforeRow = (
          await c.query<Record<string, unknown>>(
            `SELECT * FROM ${this.table(ctx, m)} WHERE id = $1 AND deleted_at IS NULL FOR NO KEY UPDATE`,
            [id],
          )
        ).rows[0];
        if (!beforeRow) throw new DomainError('NOT_FOUND', `${m.object.labelSingular} ${id} does not exist`);
        if (Number(beforeRow['version']) !== expectedVersion) {
          throw new DomainError(
            'VERSION_CONFLICT',
            `${m.object.labelSingular} was changed by someone else (now version ${String(beforeRow['version'])}); reload and try again`,
            {
              current: Number(beforeRow['version']),
            },
          );
        }
        await this.guard(c, ctx, guards);
        await this.members(c, ctx, m, cols);
        const sets = names.map((n, i) => `${ident(n)} = $${i + 3}`);
        const row = (
          await c.query<Record<string, unknown>>(
            `UPDATE ${this.table(ctx, m)} SET version = version + 1, updated_at = now(), updated_by = $2${sets.map((s) => `, ${s}`).join('')} WHERE id = $1 RETURNING *`,
            [id, JSON.stringify(ctx.actor), ...names.map((n) => cols[n])],
          )
        ).rows[0];
        if (!row) throw new DomainError('INTERNAL', 'update returned no row');
        const before = this.toJson(m, beforeRow);
        const after = this.toJson(m, row);
        await guards?.saved?.(kyselyOn(c), id);
        await this.trail(c, ctx, m, 'update', id, before, after);
        return after;
      })
      .catch((e: unknown) => this.mapDbError(e, m));
  }

  /**
   * Move a record along a status flow: set `field` from `from` to `to`, checking the version the
   * caller decided on. The caller (the flow runtime) has already decided the move is allowed.
   * Emits `record.transitioned` instead of `record.updated`.
   */
  async transition(
    ctx: RecordContext,
    m: ObjectModel,
    id: string,
    expectedVersion: number,
    move: { readonly field: string; readonly event: string; readonly from: string; readonly to: string },
    guards?: WriteGuards,
  ): Promise<RecordJson> {
    const col = m.table.columns.find((c) => c.field === move.field);
    if (!col) throw new DomainError('VALIDATION_FAILED', `${m.object.key} has no field "${move.field}"`);
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const beforeRow = (
        await c.query<Record<string, unknown>>(
          `SELECT * FROM ${this.table(ctx, m)} WHERE id = $1 AND deleted_at IS NULL FOR NO KEY UPDATE`,
          [id],
        )
      ).rows[0];
      if (!beforeRow) throw new DomainError('NOT_FOUND', `${m.object.labelSingular} ${id} does not exist`);
      // A record from before the flow has no state yet: the rules take it as being in the first one.
      if (Number(beforeRow['version']) !== expectedVersion || (beforeRow[col.column] ?? move.from) !== move.from)
        throw new DomainError('VERSION_CONFLICT', `${m.object.labelSingular} was changed by someone else; reload and try again`, {
          current: Number(beforeRow['version']),
        });
      // Under the row lock: the guard is checked again against committed data, numbers are given.
      const numbers = encodeValues(m.fields, m.table.columns, await this.guard(c, ctx, guards), true);
      const extra = Object.keys(numbers);
      const row = (
        await c.query<Record<string, unknown>>(
          `UPDATE ${this.table(ctx, m)} SET version = version + 1, updated_at = now(), updated_by = $2, ${ident(col.column)} = $3${extra
            .map((n, i) => `, ${ident(n)} = $${i + 4}`)
            .join('')} WHERE id = $1 RETURNING *`,
          [id, JSON.stringify(ctx.actor), move.to, ...extra.map((n) => numbers[n])],
        )
      ).rows[0];
      if (!row) throw new DomainError('INTERNAL', 'update returned no row');
      const after = this.toJson(m, row);
      await this.trail(c, ctx, m, 'update', id, this.toJson(m, beforeRow), after, move);
      return after;
    });
  }

  /** Soft delete: the row stays for audit and restore; it disappears from reads. */
  async delete(ctx: RecordContext, m: ObjectModel, id: string, expectedVersion: number, guards?: WriteGuards): Promise<void> {
    await this.db.withTenant(ctx.tenantId, async (c) => {
      const beforeRow = (
        await c.query<Record<string, unknown>>(
          `SELECT * FROM ${this.table(ctx, m)} WHERE id = $1 AND deleted_at IS NULL FOR NO KEY UPDATE`,
          [id],
        )
      ).rows[0];
      if (!beforeRow) throw new DomainError('NOT_FOUND', `${m.object.labelSingular} ${id} does not exist`);
      if (Number(beforeRow['version']) !== expectedVersion)
        throw new DomainError('VERSION_CONFLICT', `${m.object.labelSingular} was changed by someone else; reload and try again`);
      await this.guard(c, ctx, guards);
      await c.query(`UPDATE ${this.table(ctx, m)} SET deleted_at = now(), version = version + 1, updated_by = $2 WHERE id = $1`, [
        id,
        JSON.stringify(ctx.actor),
      ]);
      await this.trail(c, ctx, m, 'delete', id, this.toJson(m, beforeRow), null);
    });
  }

  /**
   * Save changes of many records in one transaction: all of them, each with its history entry and event, or
   * none. A change is of field values, or a move along a status flow that the caller decided on. The number
   * of statements does not grow with the records, except for what a record's own guards ask.
   */
  async saveMany(ctx: RecordContext, m: ObjectModel, saves: readonly RecordSave[]): Promise<{ before: RecordJson; after: RecordJson }[]> {
    if (saves.length === 0) return [];
    const given = saves.map((x) => encodeValues(m.fields, m.table.columns, x.values ?? {}, true));
    const stageOf = (move: StatusChange): string => {
      const column = m.table.columns.find((c) => c.field === move.field)?.column;
      if (column === undefined) throw new DomainError('VALIDATION_FAILED', `${m.object.key} has no field "${move.field}"`);
      return column;
    };
    return this.db
      .withTenant(ctx.tenantId, async (c) => {
        const before = await this.lockAll(c, ctx, m, saves);
        for (const { id, move } of saves)
          if (move && (before.get(id)?.[stageOf(move)] ?? move.from) !== move.from) throw this.changedMeanwhile(m);
        const numbers = await this.guardAll(
          c,
          ctx,
          saves.map((x) => x.guards),
        );
        const rows = saves.map((x, i) => {
          const cols: Record<string, unknown> = {
            ...given[i],
            ...encodeValues(m.fields, m.table.columns, numbers[i] ?? {}, true),
            ...(x.move ? { [stageOf(x.move)]: x.move.to } : {}),
          };
          return { id: x.id, cols };
        });
        await this.members(c, ctx, m, ...rows.map((r) => r.cols));
        const saved = await this.writeAll(c, ctx, m, rows);
        for (const x of saves) await x.guards?.saved?.(kyselyOn(c), x.id);
        const out = saves.map((x) => {
          const was = before.get(x.id);
          const is = saved.get(x.id);
          if (!was || !is) throw new DomainError('INTERNAL', 'update returned no row');
          return { before: this.toJson(m, was), after: this.toJson(m, is), move: x.move };
        });
        await this.trailAll(
          c,
          ctx,
          m,
          out.map((r) => ({
            action: 'update',
            id: r.after.id,
            before: r.before,
            after: r.after,
            ...(r.move ? { transition: r.move } : {}),
          })),
        );
        return out.map((r) => ({ before: r.before, after: r.after }));
      })
      .catch((e: unknown) => this.mapDbError(e, m));
  }

  /** Soft-delete many records in one transaction, by the version the caller read of each: all or none. */
  async removeMany(
    ctx: RecordContext,
    m: ObjectModel,
    gone: readonly { readonly id: string; readonly version: number; readonly guards?: WriteGuards | undefined }[],
  ): Promise<void> {
    if (gone.length === 0) return;
    await this.db.withTenant(ctx.tenantId, async (c) => {
      const before = await this.lockAll(c, ctx, m, gone);
      await this.guardAll(
        c,
        ctx,
        gone.map((x) => x.guards),
      );
      await c.query(
        `UPDATE ${this.table(ctx, m)} SET deleted_at = now(), version = version + 1, updated_by = $2 WHERE id = ANY($1::uuid[])`,
        [gone.map((x) => x.id), JSON.stringify(ctx.actor)],
      );
      await this.trailAll(
        c,
        ctx,
        m,
        [...before].map(([id, row]) => ({ action: 'delete', id, before: this.toJson(m, row), after: null })),
      );
    });
  }

  private changedMeanwhile(m: ObjectModel): DomainError {
    return new DomainError('VERSION_CONFLICT', `${m.object.labelSingular} was changed by someone else; reload and try again`);
  }

  /** Lock records, always in the order of their ids, and refuse when one is not as the caller read it. */
  private async lockAll(
    c: PoolClient,
    ctx: RecordContext,
    m: ObjectModel,
    asked: readonly { readonly id: string; readonly version: number }[],
  ): Promise<Map<string, Record<string, unknown>>> {
    const { rows } = await c.query<Record<string, unknown>>(
      `SELECT * FROM ${this.table(ctx, m)} WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR NO KEY UPDATE`,
      [asked.map((x) => x.id)],
    );
    const found = new Map(rows.map((r) => [String(r['id']), r]));
    for (const { id, version } of asked) {
      const row = found.get(id);
      if (!row) throw new DomainError('NOT_FOUND', `${m.object.labelSingular} ${id} does not exist`);
      if (Number(row['version']) !== version) throw this.changedMeanwhile(m);
    }
    return found;
  }

  /** The guards of many writes: records they are part of are locked together, once each. */
  private async guardAll(c: PoolClient, ctx: RecordContext, all: readonly (WriteGuards | undefined)[]): Promise<Record<string, string>[]> {
    const groups = new Map<string, NonNullable<WriteGuards['parents']>[number][]>();
    for (const p of all.flatMap((g) => g?.parents ?? [])) {
      const key = `${p.model.table.table}.${p.field}`;
      groups.set(key, [...(groups.get(key) ?? []), p]);
    }
    for (const [, parents] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const [one] = parents;
      const col = one?.model.table.columns.find((x) => x.field === one.field);
      if (!one || !col) continue;
      const { rows } = await c.query<{ id: string; s: unknown }>(
        `SELECT id, ${ident(col.column)} AS s FROM ${this.table(ctx, one.model)} WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR NO KEY UPDATE`,
        [[...new Set(parents.map((p) => p.id))]],
      );
      const state = new Map(rows.map((r) => [r.id, r.s]));
      for (const p of parents) {
        const s = state.get(p.id);
        if (typeof s === 'string' && p.blocked.includes(s)) throw new DomainError('CONFLICT', p.message, { parent: p.id });
      }
    }
    const numbers: Record<string, string>[] = [];
    for (const g of all) numbers.push(g?.verify || g?.sequences ? await this.guard(c, ctx, { ...g, parents: [] }) : {});
    return numbers;
  }

  /** Write rows by id: one statement for all that change the same columns. */
  private async writeAll(
    c: PoolClient,
    ctx: RecordContext,
    m: ObjectModel,
    rows: readonly { readonly id: string; readonly cols: Readonly<Record<string, unknown>> }[],
  ): Promise<Map<string, Record<string, unknown>>> {
    const types = new Map(m.table.columns.flatMap((x) => [x, ...(x.companion ? [x.companion] : [])]).map((x) => [x.column, x.sqlType]));
    const alike = new Map<string, { names: string[]; rows: (typeof rows)[number][] }>();
    for (const r of rows) {
      const names = Object.keys(r.cols).sort();
      const group = alike.get(names.join()) ?? { names, rows: [] };
      group.rows.push(r);
      alike.set(names.join(), group);
    }
    const out = new Map<string, Record<string, unknown>>();
    for (const g of alike.values()) {
      const params: unknown[] = [JSON.stringify(ctx.actor)];
      const place = (v: unknown, type: string): string => `$${String(params.push(v))}::${type}`;
      const values = g.rows.map(
        (r) => `(${[place(r.id, 'uuid'), ...g.names.map((n) => place(r.cols[n], types.get(n) ?? 'text'))].join(', ')})`,
      );
      const sets = g.names.map((n, i) => `, ${ident(n)} = v.c${String(i)}`).join('');
      const sql = `UPDATE ${this.table(ctx, m)} AS t SET version = t.version + 1, updated_at = now(), updated_by = $1${sets}
        FROM (VALUES ${values.join(', ')}) AS v (${['id', ...g.names.map((_, i) => `c${String(i)}`)].join(', ')}) WHERE t.id = v.id RETURNING t.*`;
      for (const row of (await c.query<Record<string, unknown>>(sql, params)).rows) out.set(String(row['id']), row);
    }
    return out;
  }

  /**
   * Soft-delete many records in one statement, each with its history entry, whatever state they are
   * in: for taking away sample data, never for records people entered.
   */
  async deleteMany(ctx: RecordContext, m: ObjectModel, ids: readonly string[]): Promise<void> {
    await this.db.withTenant(ctx.tenantId, async (c) => {
      const actor = JSON.stringify(ctx.actor);
      const { rows } = await c.query<Record<string, unknown>>(
        `UPDATE ${this.table(ctx, m)} SET deleted_at = now(), version = version + 1, updated_by = $2
          WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL RETURNING *`,
        [ids, actor],
      );
      const gone = rows.map((r) => this.toJson(m, r));
      await c.query(
        `INSERT INTO ew.audit_log (id, tenant_id, at, actor, object, record_id, action, before, after)
         SELECT entry, $1, $2, $3, $4, record, 'delete', was::jsonb, NULL FROM unnest($5::uuid[], $6::uuid[], $7::text[]) AS x (entry, record, was)`,
        [
          ctx.tenantId,
          this.clock.now().toISOString(),
          actor,
          m.object.key,
          gone.map(() => uuidv7()),
          gone.map((r) => r.id),
          gone.map((r) => JSON.stringify(r.values)),
        ],
      );
    });
  }

  /**
   * Bring a soft-deleted record back, in one transaction with its audit entry and a
   * `record.restored` event. `expectedVersion` is the deleted record's version. A unique value
   * another live record took meanwhile is refused, naming the field, and nothing changes.
   */
  async restore(ctx: RecordContext, m: ObjectModel, id: string, expectedVersion: number, guards?: WriteGuards): Promise<RecordJson> {
    const table = this.table(ctx, m);
    try {
      return await this.db.withTenant(ctx.tenantId, async (c) => {
        const row = (
          await c.query<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = $1 AND deleted_at IS NOT NULL FOR NO KEY UPDATE`, [id])
        ).rows[0];
        if (!row) throw new DomainError('NOT_FOUND', `No deleted ${m.object.labelSingular.toLowerCase()} ${id}`);
        if (Number(row['version']) !== expectedVersion)
          throw new DomainError('VERSION_CONFLICT', `${m.object.labelSingular} was changed by someone else; reload and try again`);
        await this.guard(c, ctx, guards);
        for (const col of m.table.columns.filter((x) => x.unique)) {
          const value = row[col.column];
          if (value === null || value === undefined) continue;
          const taken = await c.query(
            `SELECT 1 FROM ${table} WHERE ${ident(col.column)} = $1 AND deleted_at IS NULL AND id <> $2 LIMIT 1`,
            [value, id],
          );
          if (taken.rowCount !== null && taken.rowCount > 0) {
            const label = m.fields.find((f) => f.key === col.field)?.label ?? col.field;
            throw new DomainError(
              'CONFLICT',
              `Another ${m.object.labelSingular.toLowerCase()} now has this ${label}; change it there first`,
              {
                field: col.field,
              },
            );
          }
        }
        const restored = (
          await c.query<Record<string, unknown>>(
            `UPDATE ${table} SET deleted_at = NULL, version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $1 RETURNING *`,
            [id, JSON.stringify(ctx.actor)],
          )
        ).rows[0];
        if (!restored) throw new DomainError('INTERNAL', 'restore returned no row');
        const after = this.toJson(m, restored);
        await this.trail(c, ctx, m, 'restore', id, null, after);
        return after;
      });
    } catch (e) {
      if (e instanceof DomainError) throw e;
      return this.mapDbError(e, m);
    }
  }

  /**
   * Deleted records, most recently deleted first, with when and by whom, within the caller's read
   * scope. Paged by a cursor on (deleted at, id). Sample data that was removed is left out.
   */
  async deleted(
    ctx: RecordContext,
    m: ObjectModel,
    q: Pick<ListQuery, 'restrict' | 'limit' | 'after'>,
  ): Promise<{ records: DeletedRecord[]; next?: string }> {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 500);
    const params: unknown[] = [];
    const where = this.conditions(ctx, m, q.restrict !== undefined ? { restrict: q.restrict } : {}, params, true);
    where.push(`NOT EXISTS (SELECT 1 FROM ew.sample_records s WHERE s.record_id = ${this.table(ctx, m)}.id AND s.removed)`);
    if (q.after !== undefined) {
      const at = parseCursor<[string, string]>(
        q.after,
        'd',
        (v) => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'string'),
      );
      params.push(at[0], at[1]);
      where.push(`(deleted_at, id) < ($${String(params.length - 1)}::timestamptz, $${String(params.length)}::uuid)`);
    }
    params.push(limit + 1);
    const sql = `SELECT *, deleted_at::text AS ew_deleted_at FROM ${this.table(ctx, m)} WHERE ${where.join(' AND ')} ORDER BY deleted_at DESC, id DESC LIMIT $${String(params.length)}`;
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const rows = (await c.query<Record<string, unknown>>(sql, params)).rows;
      const records = rows.slice(0, limit).map((r) => ({
        record: this.toJson(m, r),
        deletedAt: new Date(String(r['deleted_at'])).toISOString(),
        deletedBy: r['updated_by'] as Actor,
      }));
      const last = rows[limit - 1];
      return rows.length > limit && last
        ? { records, next: cursor('d', [String(last['ew_deleted_at']), String(last['id'])]) }
        : { records };
    });
  }

  /** SQL conditions for a query: filters, search and the caller's read restriction. */
  private conditions(
    ctx: Pick<RecordContext, 'actor' | 'tenantId'>,
    m: ObjectModel,
    q: Pick<ListQuery, 'filter' | 'search' | 'searchLinks' | 'restrict'>,
    params: unknown[],
    deleted = false,
    // A table alias, when the object is one table of a join (report queries).
    alias?: string,
  ): string[] {
    const p = alias !== undefined ? `${alias}.` : '';
    const where: string[] = [deleted ? `${p}deleted_at IS NOT NULL` : `${p}deleted_at IS NULL`];
    const col = (field: string): { column: string; type: string } => {
      // Every record can be found by its id.
      if (field === 'id' && !m.fields.some((x) => x.key === 'id')) return { column: 'id', type: 'uuid' };
      const f = m.fields.find((x) => x.key === field);
      const c = m.table.columns.find((x) => x.field === field);
      if (!f || !c) throw noSuchField(m, field);
      return { column: c.column, type: f.type };
    };
    const like = (v: unknown): string => `%${String(v).replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    const holds = (fl: Condition): string => {
      const { column, type } = col(fl.field);
      // An id compares as text, so a malformed one matches nothing instead of failing.
      const c = type === 'uuid' ? `${p}id::text` : `${p}${ident(column)}`;
      if (fl.op === 'isNull') {
        return `${c} IS ${fl.value === false ? 'NOT ' : ''}NULL`;
      }
      if (UNCOMPARED.has(type))
        throw new DomainError('VALIDATION_FAILED', `Records can be filtered by whether ${fl.field} is empty, not by its value`);
      const asked = type === 'person' ? asWho(fl.value, ctx.actor) : fl.value;
      const value = type === 'money' && typeof asked === 'object' && asked !== null ? (asked as { amount?: unknown }).amount : asked;
      if (fl.op === 'in' || fl.op === 'notIn') {
        if (!Array.isArray(value)) throw new DomainError('VALIDATION_FAILED', `"${fl.op}" needs a list for ${fl.field}`);
        params.push(value);
        // "Is none of" keeps records with no value, as people expect.
        return fl.op === 'in' ? `${c} = ANY($${params.length})` : `(${c} IS NULL OR NOT (${c} = ANY($${params.length})))`;
      }
      if (fl.op === 'contains' || fl.op === 'notContains') {
        const negate = fl.op === 'notContains';
        if (type === 'multiSelect') {
          // One choice, or a list: any of them.
          params.push(Array.isArray(value) ? value.map(String) : [String(value)]);
          return negate ? `NOT (coalesce(${c}, '{}') && $${params.length}::text[])` : `${c} && $${params.length}::text[]`;
        } else {
          params.push(like(value));
          return negate ? `(${c} IS NULL OR ${c} NOT ILIKE $${params.length})` : `${c} ILIKE $${params.length}`;
        }
      }
      const op = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[fl.op];
      params.push(value);
      return fl.op === 'neq' ? `(${c} IS NULL OR ${c} <> $${params.length})` : `${c} ${op} $${params.length}`;
    };
    for (const { or, ...first } of q.filter ?? []) {
      const each = [first, ...(or ?? [])].map(holds);
      where.push(each.length > 1 ? `(${each.map((x) => `(${x})`).join(' OR ')})` : each.join(''));
    }
    const words = (q.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
    if (words.length > 0) {
      const columns = m.fields.filter((f) => SEARCHABLE.has(f.type)).map((f) => `${p}${ident(col(f.key).column)}`);
      // The names of linked records, as the list shows them: one lookup per link, whatever the number of words.
      const linked = (q.searchLinks ?? []).flatMap(({ field, model: to, restrict }, n) => {
        const title = titleKey(to);
        // A name that is kept from the reader is not searched: finding by it would tell it.
        const at = to.fields.some((f) => f.key === title) ? to.table.columns.find((c) => c.field === title)?.column : undefined;
        if (at === undefined) return [];
        const as = `s${String(n)}`;
        const may = this.conditions(ctx, to, restrict !== undefined ? { restrict } : {}, params, false, as).join(' AND ');
        const from = `${ident(tenantSchema(ctx.tenantId))}.${ident(to.table.table)}`;
        return [
          (param: string) =>
            `${p}${ident(col(field).column)} IN (SELECT ${as}.id FROM ${from} ${as} WHERE ${may} AND ${as}.${ident(at)}::text ILIKE ${param})`,
        ];
      });
      if (columns.length === 0 && linked.length === 0) where.push('false');
      const phones = m.fields.filter((f) => f.type === 'phone').map((f) => `${p}${ident(col(f.key).column)}`);
      for (const w of words) {
        params.push(like(w));
        const named = `$${String(params.length)}`;
        const any = [...columns.map((c) => `${c} ILIKE ${named}`), ...linked.map((l) => l(named))];
        // A phone number is found however its digits were spaced.
        if (phones.length > 0 && /^\+?\d{4,}$/.test(w)) {
          params.push(like(w.replace('+', '')));
          any.push(...phones.map((c) => `regexp_replace(${c}, '\\D', '', 'g') LIKE $${params.length}`));
        }
        if (any.length > 0) where.push(`(${any.join(' OR ')})`);
      }
    }
    if (q.restrict) {
      const any: string[] = [];
      if (q.restrict.ownedBy !== undefined) {
        params.push(q.restrict.ownedBy);
        any.push(
          `(${p}created_by->>'type' = 'user' AND ${p}created_by->>'id' = $${params.length})`,
          `(${p}created_by->>'type' = 'agent' AND ${p}created_by->>'onBehalfOf' = $${params.length})`,
        );
      }
      if (q.restrict.ids.length > 0) {
        params.push(q.restrict.ids);
        any.push(`${p}id = ANY($${params.length}::uuid[])`);
      }
      where.push(any.length > 0 ? `(${any.join(' OR ')})` : 'false');
    }
    return where;
  }

  /**
   * How many records match, in total and per value of a field (for kanban columns and groups).
   * Same filters, search and read restriction as `list`. Multi-value fields are not groupable.
   */
  /**
   * How many records match the filters, or the sum of a number or money field over them, leaving
   * out one record (the one a rule checks). For rules: no caller restriction applies here; the
   * caller decides what to reveal. A sum over no records is null; money in several currencies is
   * refused rather than added up.
   */
  async aggregate(ctx: RecordContext, m: ObjectModel, a: AggregateQuery): Promise<AggregateValue> {
    return this.db.withTenant(ctx.tenantId, (c) => this.aggregateOn(c, ctx, m, a));
  }

  /**
   * Grouped totals in one statement: the object joined to the records its relations point to (one
   * level), filtered, restricted to what the caller may read, grouped by up to three fields. Sums
   * stay exact; money in several currencies within one group is refused rather than added up.
   */
  async groups(ctx: RecordContext, m: ObjectModel, q: GroupQuery): Promise<GroupRow[]> {
    return this.db.withTenant(ctx.tenantId, (c) => this.groupsOn(c, ctx, m, q));
  }

  private async groupsOn(c: PoolClient, ctx: RecordContext, m: ObjectModel, q: GroupQuery): Promise<GroupRow[]> {
    if (q.groupBy.length > 3) throw new DomainError('VALIDATION_FAILED', 'Group by at most three fields');
    const params: unknown[] = [];
    const joins = new Map<string, { alias: string; model: ObjectModel }>();
    const join = (path: FieldPath): string => {
      if (!path.via) return 'b';
      const found = joins.get(path.via.relation);
      if (found) return found.alias;
      const rel = m.fields.find((f) => f.key === path.via?.relation);
      if (!rel && m.withheld?.keys.has(path.via.relation) === true) throw noSuchField(m, path.via.relation);
      if (rel?.type !== 'relation' || rel.target !== path.via.model.object.key)
        throw new DomainError(
          'VALIDATION_FAILED',
          `${m.object.key} has no relation "${path.via.relation}" to ${path.via.model.object.key}`,
        );
      const alias = `j${joins.size}`;
      joins.set(path.via.relation, { alias, model: path.via.model });
      return alias;
    };
    const column = (path: FieldPath): { sql: string; type: string } => {
      const model = path.via?.model ?? m;
      const f = model.fields.find((x) => x.key === path.field);
      const c = model.table.columns.find((x) => x.field === path.field);
      if (!f || !c) throw noSuchField(model, path.field);
      if (f.type === 'multiSelect' || UNCOMPARED.has(f.type)) throw new DomainError('VALIDATION_FAILED', `${f.label} cannot be grouped`);
      return { sql: `${join(path)}.${ident(c.column)}`, type: f.type };
    };
    const keys = q.groupBy.map((g) => {
      const { sql, type } = column(g);
      if (g.bucket === undefined) return sql;
      if (type !== 'date' && type !== 'datetime') throw new DomainError('VALIDATION_FAILED', `Only dates can be grouped by ${g.bucket}`);
      if (g.bucket === 'hour' && type !== 'datetime') throw new DomainError('VALIDATION_FAILED', 'Only date-times can be grouped by hour');
      // A date-time is bucketed on the workspace's clock, not UTC.
      let local = sql;
      if (type === 'datetime') {
        params.push(q.timeZone ?? 'UTC');
        local = `(${sql} AT TIME ZONE $${params.length})`;
      }
      if (g.bucket === 'weekday') return `extract(isodow FROM ${local})::int`;
      if (g.bucket === 'hour') return `extract(hour FROM ${local})::int`;
      if (g.bucket === 'day') return `to_char(${local}, 'YYYY-MM-DD')`;
      return `to_char(date_trunc('${g.bucket}', ${local}), 'YYYY-MM-DD')`;
    });
    for (const g of q.filter) join(g);
    // Related records a conditional measure reads are joined too (left: the measure decides).
    for (const x of q.measures ?? []) for (const fl of x.filter ?? []) join(fl);
    // The day each record's money is converted on.
    // Every parameter must be used, so the time zone is added only when a measure needs the day.
    const rateDate = q.inBase?.date ? column(q.inBase.date) : undefined;
    let rateDayExpr: string | undefined;
    const rateDay = (): string => {
      if (rateDayExpr !== undefined) return rateDayExpr;
      if (rateDate?.type === 'date') return (rateDayExpr = rateDate.sql);
      params.push(q.timeZone ?? 'UTC');
      const tz = `$${params.length}`;
      return (rateDayExpr =
        rateDate?.type === 'datetime' ? `(${rateDate.sql} AT TIME ZONE ${tz})::date` : `(b.created_at AT TIME ZONE ${tz})::date`);
    };
    const where = this.conditions(
      ctx,
      m,
      { filter: q.filter.filter((x) => !x.via), ...(q.restrict ? { restrict: q.restrict } : {}) },
      params,
      false,
      'b',
    );
    if (q.exclude !== undefined) {
      params.push(q.exclude);
      where.push(`b.id <> $${params.length}::uuid`);
    }
    const on: string[] = [];
    for (const [relation, j] of joins) {
      const relCol = m.table.columns.find((x) => x.field === relation);
      if (!relCol) throw new DomainError('VALIDATION_FAILED', `${m.object.key} has no field "${relation}"`);
      const restrict = q.relatedRestrict?.[relation];
      const conds = this.conditions(
        ctx,
        j.model,
        { filter: q.filter.filter((x) => x.via?.relation === relation), ...(restrict ? { restrict } : {}) },
        params,
        false,
        j.alias,
      );
      // A filter or restriction on the related record makes it required (an inner join).
      const inner = conds.length > 1;
      on.push(
        `${inner ? 'JOIN' : 'LEFT JOIN'} ${this.table(ctx, j.model)} ${j.alias} ON ${j.alias}.id = b.${ident(relCol.column)} AND ${conds.join(' AND ')}`,
      );
    }
    const all: GroupMeasure[] = [...q.sums.map((x) => ({ name: x.name, op: 'sum' as const, field: x.field })), ...(q.measures ?? [])];
    const measures = all.map((x) => {
      let only = '';
      if (x.filter && x.filter.length > 0) {
        // A conditional measure: only the records that pass its filter count.
        for (const fl of x.filter) join(fl);
        const conds = [
          ...this.conditions(ctx, m, { filter: x.filter.filter((fl) => !fl.via) }, params, false, 'b').slice(1),
          ...x.filter
            .filter((fl) => fl.via)
            .flatMap((fl) =>
              this.conditions(
                ctx,
                fl.via?.model ?? m,
                { filter: [{ field: fl.field, op: fl.op, value: fl.value }] },
                params,
                false,
                join(fl),
              ).slice(1),
            ),
        ];
        if (conds.length > 0) only = ` FILTER (WHERE ${conds.join(' AND ')})`;
      }
      if (x.op === 'count') return { name: x.name, label: x.name, sql: `count(*)${only}`, currency: undefined, only, fixed: undefined };
      const f = m.fields.find((y) => y.key === x.field);
      const c = m.table.columns.find((y) => y.field === x.field);
      if (!f || !c) throw noSuchField(m, x.field ?? '');
      const value = `b.${ident(c.column)}`;
      if (x.op === 'countDistinct')
        return { name: x.name, label: f.label, sql: `count(DISTINCT ${value})${only}`, currency: undefined, only, fixed: undefined };
      if (!['integer', 'decimal', 'money'].includes(f.type))
        throw new DomainError('VALIDATION_FAILED', `${f.label} is not a number or an amount, so it cannot be added up`);
      const currency = f.type === 'money' ? `b.${ident(`${c.column}_currency`)}` : undefined;
      if (f.type === 'money' && q.inBase && currency !== undefined) {
        // In the base currency: a converted field's base amount, else the amount at the day's rate.
        const exp = currencyExponent(q.inBase.currency);
        const baseCol = f.convert !== undefined ? m.table.columns.find((y) => y.field === `${f.key}Base`) : undefined;
        let v: string;
        if (baseCol) v = `b.${ident(baseCol.column)}`;
        else {
          params.push(q.inBase.currency);
          const bp = `$${params.length}::text`;
          v = `(${value} * ew.fx_rate(${currency}, ${bp}, ${rateDay()}))`;
        }
        return {
          name: x.name,
          label: f.label,
          sql: `round(${x.op}(${v})${only}, ${String(exp)})`,
          currency: undefined,
          only,
          fixed: q.inBase.currency,
        };
      }
      // An average keeps money to cents and other numbers to six places.
      const sql = x.op === 'avg' ? `round(avg(${value})${only}, ${f.type === 'money' ? 2 : 6})` : `${x.op}(${value})${only}`;
      return { name: x.name, label: f.label, sql, currency, only, fixed: undefined as string | undefined };
    });
    const select = [
      ...keys.map((k, i) => `${k} AS k${i}`),
      ...measures.flatMap((x, i) => [
        `(${x.sql})::text AS s${i}`,
        ...(x.currency !== undefined ? [`count(DISTINCT ${x.currency})${x.only} AS n${i}`, `min(${x.currency})${x.only} AS c${i}`] : []),
      ]),
      'count(*) AS n',
    ];
    const order: string[] = [];
    if (q.orderBy) {
      const i = measures.findIndex((x) => x.name === q.orderBy?.measure);
      if (i < 0) throw new DomainError('VALIDATION_FAILED', `There is no measure "${q.orderBy.measure}" to order by`);
      order.push(`(${measures[i]?.sql ?? ''}) ${q.orderBy.direction === 'desc' ? 'DESC' : 'ASC'} NULLS LAST`);
    }
    order.push(...keys.map((k) => `${k} NULLS LAST`));
    const limit = Math.min(q.limit ?? 1000, 5000);
    const top = q.top !== undefined ? Math.max(1, Math.min(q.top, 5000)) : undefined;
    const sql = `SELECT ${select.join(', ')} FROM ${this.table(ctx, m)} b ${on.join(' ')} WHERE ${where.join(' AND ')}${
      keys.length > 0 ? ` GROUP BY ${keys.join(', ')} ORDER BY ${order.join(', ')}` : ''
    } LIMIT ${String(top ?? limit + 1)}`;
    {
      const rows = (await c.query<Record<string, unknown>>(sql, params).catch(noRate)).rows;
      if (top === undefined && rows.length > limit)
        throw new DomainError('VALIDATION_FAILED', `More than ${String(limit)} groups; narrow the report`);
      return rows.map((r) => {
        const out: Record<string, string | null> = {};
        const currencies: Record<string, string | null> = {};
        measures.forEach((x, i) => {
          if (x.currency !== undefined && Number(r[`n${i}`]) > 1)
            throw new DomainError('VALIDATION_FAILED', `${x.label} is in several currencies, so it cannot be added up`);
          const v = r[`s${i}`];
          out[x.name] = typeof v === 'string' ? v : null;
          currencies[x.name] =
            x.fixed !== undefined
              ? out[x.name] === null
                ? null
                : x.fixed
              : x.currency !== undefined
                ? ((r[`c${i}`] as string | null) ?? null)
                : null;
        });
        return {
          keys: keys.map((_, i) => {
            const v = r[`k${i}`];
            return v instanceof Date ? v.toISOString() : (v ?? null);
          }),
          sums: out,
          currencies,
          count: Number(r['n']),
        };
      });
    }
  }

  private async aggregateOn(c: PoolClient, ctx: RecordContext, m: ObjectModel, a: AggregateQuery): Promise<AggregateValue> {
    const params: unknown[] = [];
    const where = this.conditions(ctx, m, { filter: a.filter ?? [] }, params);
    if (a.exclude !== undefined) {
      params.push(a.exclude);
      where.push(`id <> $${params.length}::uuid`);
    }
    const table = this.table(ctx, m);
    if (a.measure === 'count') {
      const r = await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE ${where.join(' AND ')}`, params);
      return Number(r.rows[0]?.n ?? 0);
    }
    const f = m.fields.find((x) => x.key === a.field);
    const col = m.table.columns.find((x) => x.field === a.field);
    if (!f || !col || !['integer', 'decimal', 'money'].includes(f.type))
      throw new DomainError('VALIDATION_FAILED', `${m.object.key} has no number or money field "${String(a.field)}" to add up`);
    const amount = ident(col.column);
    const currency = ident(`${col.column}_currency`);
    if (f.type !== 'money') {
      const r = await c.query<{ s: string | null }>(`SELECT sum(${amount})::text AS s FROM ${table} WHERE ${where.join(' AND ')}`, params);
      return r.rows[0]?.s ?? null;
    }
    const r = await c.query<{ s: string | null; n: string; cur: string | null }>(
      `SELECT sum(${amount})::text AS s, count(DISTINCT ${currency}) AS n, min(${currency}) AS cur FROM ${table} WHERE ${where.join(' AND ')}`,
      params,
    );
    const row = r.rows[0];
    if (!row?.s || row.cur === null) return null;
    if (Number(row.n) > 1) throw new DomainError('VALIDATION_FAILED', `${f.label} is in several currencies, so it cannot be added up`);
    return { amount: row.s, currency: row.cur };
  }

  /** Whether any record, deleted ones included, holds a value in this field. */
  async anyValue(ctx: RecordContext, m: ObjectModel, field: string): Promise<boolean> {
    const col = m.table.columns.find((c) => c.field === field);
    if (!col) return false;
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const r = await c.query<{ e: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM ${this.table(ctx, m)} WHERE ${ident(col.column)} IS NOT NULL) AS e`,
      );
      return r.rows[0]?.e === true;
    });
  }

  async count(
    ctx: RecordContext,
    m: ObjectModel,
    q: Pick<ListQuery, 'filter' | 'search' | 'searchLinks' | 'restrict'> & { readonly groupBy?: string } = {},
  ): Promise<{ total: number; groups?: { value: string | null; count: number }[] }> {
    const params: unknown[] = [];
    const where = this.conditions(ctx, m, q, params);
    let group: string | undefined;
    if (q.groupBy !== undefined) {
      const f = m.fields.find((x) => x.key === q.groupBy);
      const c = m.table.columns.find((x) => x.field === q.groupBy);
      if (!f || !c) throw noSuchField(m, q.groupBy);
      if (!['select', 'status', 'boolean', 'relation', 'person', 'text'].includes(f.type))
        throw new DomainError('VALIDATION_FAILED', `Records cannot be grouped by a ${f.type} field`);
      group = ident(c.column);
    }
    const table = this.table(ctx, m);
    return this.db.withTenant(ctx.tenantId, async (c) => {
      if (group === undefined) {
        const r = await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE ${where.join(' AND ')}`, params);
        return { total: Number(r.rows[0]?.n ?? 0) };
      }
      const r = await c.query<{ v: unknown; n: string }>(
        `SELECT ${group} AS v, count(*) AS n FROM ${table} WHERE ${where.join(' AND ')} GROUP BY ${group} ORDER BY 1 NULLS LAST`,
        params,
      );
      const text = (v: unknown): string | null =>
        v === null ? null : typeof v === 'string' ? v : typeof v === 'boolean' || typeof v === 'number' ? String(v) : JSON.stringify(v);
      const groups = r.rows.map((row) => ({ value: text(row.v), count: Number(row.n) }));
      return { total: groups.reduce((a, g) => a + g.count, 0), groups };
    });
  }

  /**
   * How many records match each of several queries, in one statement: a count per view comes back
   * from one round trip, never a query per view.
   */
  async countEach(
    ctx: RecordContext,
    m: ObjectModel,
    queries: readonly Pick<ListQuery, 'filter' | 'search'>[],
    restrict?: ListQuery['restrict'],
    searchLinks?: ListQuery['searchLinks'],
  ): Promise<number[]> {
    if (queries.length === 0) return [];
    const params: unknown[] = [];
    const base = this.conditions(ctx, m, restrict !== undefined ? { restrict } : {}, params);
    const counts = queries.map((q, i) => {
      const own = this.conditions(
        ctx,
        m,
        {
          ...(q.filter !== undefined ? { filter: q.filter } : {}),
          ...(q.search !== undefined ? { search: q.search } : {}),
          ...(searchLinks !== undefined ? { searchLinks } : {}),
        },
        params,
      );
      return `count(*) FILTER (WHERE ${own.join(' AND ')}) AS n${String(i)}`;
    });
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const r = await c.query<Record<string, string>>(
        `SELECT ${counts.join(', ')} FROM ${this.table(ctx, m)} WHERE ${base.join(' AND ')}`,
        params,
      );
      const row = r.rows[0] ?? {};
      return queries.map((_, i) => Number(row[`n${String(i)}`] ?? 0));
    });
  }

  /**
   * The titles of the given records, in one statement, for lists that show linked records by name.
   * Records the caller may not read, or that were deleted, are left out.
   */
  async titles(
    ctx: RecordContext,
    m: ObjectModel,
    ids: readonly string[],
    restrict?: ListQuery['restrict'],
  ): Promise<Record<string, string>> {
    if (ids.length === 0) return {};
    const key = titleKey(m);
    const column = m.table.columns.find((x) => x.field === key)?.column;
    const params: unknown[] = [];
    const where = this.conditions(ctx, m, restrict !== undefined ? { restrict } : {}, params);
    params.push([...new Set(ids)]);
    where.push(`id = ANY($${String(params.length)}::uuid[])`);
    const title = column !== undefined ? `${ident(column)}::text` : 'NULL';
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const r = await c.query<{ id: string; t: string | null }>(
        `SELECT id, ${title} AS t FROM ${this.table(ctx, m)} WHERE ${where.join(' AND ')}`,
        params,
      );
      return Object.fromEntries(r.rows.map((row) => [row.id, row.t ?? '']));
    });
  }

  /**
   * Records of several objects whose text has every word, in one statement: at most `each` per object,
   * those whose title starts with the words first, then the ones whose title has them, then the latest.
   */
  async searchAll(ctx: RecordContext, places: readonly SearchPlace[], search: string, each: number): Promise<SearchHit[]> {
    const words = search.trim().split(/\s+/).filter(Boolean).slice(0, 8);
    if (words.length === 0) return [];
    const params: unknown[] = [];
    const parts = places.flatMap(({ model: m, restrict }, at) => {
      const texts = m.fields.filter((f) => SEARCHABLE.has(f.type));
      const key = titleKey(m);
      const column = (k: string | undefined): string | undefined => m.table.columns.find((c) => c.field === k)?.column;
      if (texts.length === 0) return [];
      const where = this.conditions(ctx, m, { search, ...(restrict !== undefined ? { restrict } : {}) }, params);
      const own = column(key);
      const title = own !== undefined ? `coalesce(${ident(own)}::text, '')` : `''`;
      params.push(words.join(' ').toLowerCase());
      const all = `$${String(params.length)}`;
      const rank = `CASE WHEN starts_with(lower(${title}), ${all}) THEN 0 WHEN strpos(lower(${title}), ${all}) > 0 THEN 1 ELSE 2 END`;
      const cells = texts.map((f) => `left(${ident(column(f.key) ?? '')}, 2000)`).join(', ');
      return [
        `(SELECT ${String(at)} AS place, id, ${title} AS title, ARRAY[${cells}]::text[] AS texts, ${rank} AS rank, updated_at
           FROM ${this.table(ctx, m)} WHERE ${where.join(' AND ')} ORDER BY rank, updated_at DESC, id LIMIT ${String(each)})`,
      ];
    });
    if (parts.length === 0) return [];
    const { rows } = await this.db.withTenant(ctx.tenantId, (c) =>
      c.query<{ place: number; id: string; title: string; texts: (string | null)[] }>(
        `SELECT place, id, title, texts FROM (${parts.join(' UNION ALL ')}) AS found ORDER BY rank, updated_at DESC, id`,
        params,
      ),
    );
    return rows.flatMap((r) => {
      const m = places[r.place]?.model;
      if (!m) return [];
      const texts = m.fields.filter((f) => SEARCHABLE.has(f.type));
      const has = (text: string): boolean => words.some((w) => text.toLowerCase().includes(w.toLowerCase()));
      const at = has(r.title) ? -1 : r.texts.findIndex((t) => t !== null && has(t));
      const text = r.texts[at];
      const field = texts[at];
      return [
        {
          object: m.object.key,
          id: r.id,
          title: r.title,
          ...(field && typeof text === 'string' ? { found: { label: field.label, text: around(text, words[0] ?? '') } } : {}),
        },
      ];
    });
  }

  async list(ctx: RecordContext, m: ObjectModel, q: ListQuery = {}): Promise<{ records: RecordJson[]; next?: string }> {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 500);
    const params: unknown[] = [];
    const where = this.conditions(ctx, m, q, params);
    const col = (field: string): ColumnSpec => {
      const c = m.table.columns.find((x) => x.field === field);
      if (!c || !m.fields.some((f) => f.key === field)) throw noSuchField(m, field);
      if (UNCOMPARED.has(m.fields.find((f) => f.key === field)?.type ?? ''))
        throw new DomainError('VALIDATION_FAILED', `Records cannot be sorted by ${field}`);
      return c;
    };
    // The full order: the requested sorts (empty values last), then created_at and id, so every
    // row has exactly one place and a page can continue right after the last row it showed.
    const keys: SortKey[] = [
      ...(q.sort ?? []).map((s) => {
        if (s.field === 'createdAt' && !m.fields.some((f) => f.key === s.field))
          return { expr: 'created_at', type: 'timestamptz', desc: s.direction === 'desc', nullable: false };
        const c = col(s.field);
        const [expr, type] = this.placeOf(ctx, m, c, params) ?? [ident(c.column), c.sqlType];
        return { expr, type, desc: s.direction === 'desc', nullable: true };
      }),
      { expr: 'created_at', type: 'timestamptz', desc: false, nullable: false },
      { expr: 'id', type: 'uuid', desc: false, nullable: false },
    ];
    const signature = (q.sort ?? []).map((s) => `${s.field}:${s.direction}`).join(',');
    const order = keys.map((k) => `${k.expr} ${k.desc ? 'DESC' : 'ASC'}${k.nullable ? ' NULLS LAST' : ''}`);
    let offset = 0;
    if (q.after !== undefined && q.after.startsWith('k.')) {
      const at = parseCursor<{ s: string; v: (string | null)[] }>(
        q.after,
        'k',
        (v) =>
          typeof v === 'object' &&
          v !== null &&
          typeof (v as { s?: unknown }).s === 'string' &&
          Array.isArray((v as { v?: unknown }).v) &&
          (v as { v: unknown[] }).v.length === keys.length &&
          (v as { v: unknown[] }).v.every((x) => x === null || typeof x === 'string'),
      );
      if (at.s !== signature) throw new DomainError('VALIDATION_FAILED', 'This page cursor belongs to another sort order');
      where.push(afterKeys(keys, at.v, params));
    } else if (q.after !== undefined) {
      // Offset cursors from earlier clients keep working for one release.
      offset = Number.parseInt(Buffer.from(q.after, 'base64url').toString('utf8'), 10);
      if (!Number.isSafeInteger(offset) || offset < 0) throw new DomainError('VALIDATION_FAILED', 'Invalid cursor');
    }
    params.push(limit + 1, offset);
    const picked = keys.map((k, i) => `${k.expr}::text AS ew_k${String(i)}`).join(', ');
    const sql = `SELECT *, ${picked} FROM ${this.table(ctx, m)} WHERE ${where.join(' AND ')} ORDER BY ${order.join(', ')} LIMIT $${String(params.length - 1)} OFFSET $${String(params.length)}`;
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const rows = (await c.query<Record<string, unknown>>(sql, params)).rows;
      const records = rows.slice(0, limit).map((r) => this.toJson(m, r));
      const last = rows[limit - 1];
      if (rows.length <= limit || !last) return { records };
      const values = keys.map((_, i) => {
        // Selected as ::text, so each value is a string or null.
        const v = last[`ew_k${String(i)}`];
        return typeof v === 'string' ? v : null;
      });
      return { records, next: cursor('k', { s: signature, v: values }) };
    });
  }

  /**
   * The next records in the order of their ids: for work that goes through all of them, where a page must
   * not cost more as the object grows.
   */
  async walk(ctx: RecordContext, m: ObjectModel, limit: number, after?: string): Promise<RecordJson[]> {
    const more = after !== undefined ? ' AND id > $2::uuid' : '';
    const sql = `SELECT * FROM ${this.table(ctx, m)} WHERE deleted_at IS NULL${more} ORDER BY id LIMIT $1`;
    return this.db.withTenant(ctx.tenantId, async (c) =>
      (await c.query<Record<string, unknown>>(sql, after !== undefined ? [limit, after] : [limit])).rows.map((r) => this.toJson(m, r)),
    );
  }

  /** The latest changes of one record, last first: who made each, and what it held before and after. */
  async latest(
    ctx: RecordContext,
    m: ObjectModel,
    id: string,
    limit: number,
  ): Promise<{ actor: Actor; before: RecordJson['values'] | null; after: RecordJson['values'] | null }[]> {
    return this.db.withTenant(
      ctx.tenantId,
      async (c) =>
        (
          await c.query<{ actor: Actor; before: RecordJson['values'] | null; after: RecordJson['values'] | null }>(
            'SELECT actor, before, after FROM ew.audit_log WHERE object = $1 AND record_id = $2 ORDER BY at DESC, id DESC LIMIT $3',
            [m.object.key, id, limit],
          )
        ).rows,
    );
  }

  /** The audit trail of one record, oldest first. */
  async history(
    ctx: RecordContext,
    m: ObjectModel,
    id: string,
  ): Promise<{ at: string; actor: Actor; action: string; before: unknown; after: unknown }[]> {
    return this.db.withTenant(ctx.tenantId, async (c) =>
      (
        await c.query<{ at: Date; actor: Actor; action: string; before: unknown; after: unknown }>(
          'SELECT at, actor, action, before, after FROM ew.audit_log WHERE object = $1 AND record_id = $2 ORDER BY at, id',
          [m.object.key, id],
        )
      ).rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() })),
    );
  }
}

/** A deleted record, with when it was deleted and by whom. */
export interface DeletedRecord {
  readonly record: RecordJson;
  readonly deletedAt: string;
  readonly deletedBy: Actor;
}

/** One column of a list's full order. */
interface SortKey {
  readonly expr: string;
  readonly type: string;
  readonly desc: boolean;
  readonly nullable: boolean;
}

/** An opaque cursor: a kind letter, a dot, then base64url JSON. */
function cursor(kind: string, value: unknown): string {
  return `${kind}.${Buffer.from(JSON.stringify(value)).toString('base64url')}`;
}

function parseCursor<T>(raw: string, kind: string, valid: (v: unknown) => boolean): T {
  if (!raw.startsWith(`${kind}.`)) throw new DomainError('VALIDATION_FAILED', 'Invalid cursor');
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(raw.slice(kind.length + 1), 'base64url').toString('utf8'));
  } catch {
    throw new DomainError('VALIDATION_FAILED', 'Invalid cursor');
  }
  if (!valid(v)) throw new DomainError('VALIDATION_FAILED', 'Invalid cursor');
  return v as T;
}

/**
 * Rows strictly after the given sort values, in the list's order: for each key, the earlier keys
 * equal and this one later. "Later" follows the direction, and empty values come last, so after
 * a value come the larger (or smaller) ones and then the empty ones; after an empty value only
 * ties on the next keys. Values are text cast back to the column's type.
 */
function afterKeys(keys: readonly SortKey[], values: readonly (string | null)[], params: unknown[]): string {
  const ph = (v: string, type: string): string => {
    params.push(v);
    return `$${String(params.length)}::${type}`;
  };
  const eq = (k: SortKey, v: string | null): string => (v === null ? `${k.expr} IS NULL` : `${k.expr} = ${ph(v, k.type)}`);
  const later = (k: SortKey, v: string | null): string => {
    if (v === null) return 'false';
    const cmp = `${k.expr} ${k.desc ? '<' : '>'} ${ph(v, k.type)}`;
    return k.nullable ? `(${cmp} OR ${k.expr} IS NULL)` : cmp;
  };
  const branches = keys.map((k, i) =>
    [...keys.slice(0, i).map((e, j) => eq(e, values[j] ?? null)), later(k, values[i] ?? null)].join(' AND '),
  );
  return `(${branches.map((b) => `(${b})`).join(' OR ')})`;
}

/** A missing exchange rate (SQLSTATE EW001 from ew.fx_rate) as a validation error people can act on. */
function noRate(e: unknown): never {
  if (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'EW001')
    throw new DomainError('VALIDATION_FAILED', `${(e as Error).message}. Add one in Settings > Currencies.`);
  throw e;
}

/** A piece of a long text around a word, on one line. */
function around(text: string, word: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= 90) return line;
  const at = Math.max(0, line.toLowerCase().indexOf(word.toLowerCase()) - 30);
  return `${at > 0 ? '…' : ''}${line.slice(at, at + 90).trim()}${at + 90 < line.length ? '…' : ''}`;
}

/** Who a filter on a person means: "@me" is the person who asks, also through an agent of theirs. */
function asWho(value: unknown, actor: Actor): unknown {
  const me = actor.type === 'user' ? actor.id : actor.type === 'agent' ? actor.onBehalfOf : null;
  if (Array.isArray(value)) return value.map((v) => (v === ME ? me : (v as unknown)));
  return value === ME ? me : value;
}
