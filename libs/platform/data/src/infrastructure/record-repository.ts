import pg, { type PoolClient } from 'pg';
import type { Actor } from '@ew/shared/contracts';
import { ident, tenantSchema, type TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import type { ObjectModel } from '../domain/object-model';
import { decodeValues, encodeValues, type FieldValue } from '../domain/values';

// Dates stay "YYYY-MM-DD" strings: never shifted through a JavaScript Date in local time.
pg.types.setTypeParser(pg.types.builtins.DATE, (v: string) => v);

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

/** Field types that search looks in. */
const SEARCHABLE: ReadonlySet<string> = new Set(['text', 'longText', 'email', 'phone', 'url']);

export interface ListQuery {
  readonly filter?: readonly { field: string; op: FilterOp; value?: unknown }[];
  /** Words that must each appear in one of the record's text fields (any case). */
  readonly search?: string;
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

  private async trail(
    c: PoolClient,
    ctx: RecordContext,
    m: ObjectModel,
    action: 'create' | 'update' | 'delete',
    id: string,
    before: RecordJson | null,
    after: RecordJson | null,
    transition?: { readonly field: string; readonly event: string; readonly from: string; readonly to: string },
  ): Promise<void> {
    const at = this.clock.now().toISOString();
    await c.query(
      'INSERT INTO ew.audit_log (id, tenant_id, at, actor, object, record_id, action, before, after) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [
        uuidv7(),
        ctx.tenantId,
        at,
        JSON.stringify(ctx.actor),
        m.object.key,
        id,
        action,
        before === null ? null : JSON.stringify(before.values),
        after === null ? null : JSON.stringify(after.values),
      ],
    );
    const type = transition
      ? 'record.transitioned'
      : { create: 'record.created', update: 'record.updated', delete: 'record.deleted' }[action];
    await c.query('INSERT INTO ew.outbox (id, tenant_id, type, version, occurred_at, actor, payload) VALUES ($1,$2,$3,1,$4,$5,$6)', [
      uuidv7(),
      ctx.tenantId,
      type,
      at,
      JSON.stringify(ctx.actor),
      JSON.stringify({
        object: m.object.key,
        id,
        before: before?.values ?? null,
        after: after?.values ?? null,
        ...(transition ? { transition } : {}),
      }),
    ]);
  }

  private mapDbError(e: unknown): never {
    const code = typeof e === 'object' && e !== null ? (e as { code?: string }).code : undefined;
    if (code === '23505') {
      const constraint = (e as { constraint?: string }).constraint ?? '';
      if (constraint.endsWith('_pkey')) throw new DomainError('CONFLICT', 'A record with this id already exists', { reason: 'id' });
      throw new DomainError('CONFLICT', 'Another record already has this value for a unique field');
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
    opts: { readonly id?: string } = {},
  ): Promise<RecordJson> {
    const cols = encodeValues(m.fields, m.table.columns, input, false);
    const id = opts.id ?? uuidv7();
    const names = Object.keys(cols);
    const actor = JSON.stringify(ctx.actor);
    const params: unknown[] = [id, ctx.tenantId, actor, actor, ...names.map((n) => cols[n])];
    const sql = `INSERT INTO ${this.table(ctx, m)} (id, tenant_id, created_by, updated_by${names.map((n) => `, ${ident(n)}`).join('')})
      VALUES ($1, $2, $3, $4${names.map((_, i) => `, $${i + 5}`).join('')}) RETURNING *`;
    return this.db
      .withTenant(ctx.tenantId, async (c) => {
        const row = (await c.query<Record<string, unknown>>(sql, params)).rows[0];
        if (!row) throw new DomainError('INTERNAL', 'insert returned no row');
        const rec = this.toJson(m, row);
        await this.trail(c, ctx, m, 'create', id, null, rec);
        return rec;
      })
      .catch((e: unknown) => this.mapDbError(e));
  }

  async get(ctx: RecordContext, m: ObjectModel, id: string): Promise<RecordJson | undefined> {
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const row = (await c.query<Record<string, unknown>>(`SELECT * FROM ${this.table(ctx, m)} WHERE id = $1 AND deleted_at IS NULL`, [id]))
        .rows[0];
      return row ? this.toJson(m, row) : undefined;
    });
  }

  async update(
    ctx: RecordContext,
    m: ObjectModel,
    id: string,
    expectedVersion: number,
    input: Record<string, unknown>,
  ): Promise<RecordJson> {
    const cols = encodeValues(m.fields, m.table.columns, input, true);
    const names = Object.keys(cols);
    return this.db
      .withTenant(ctx.tenantId, async (c) => {
        const beforeRow = (
          await c.query<Record<string, unknown>>(`SELECT * FROM ${this.table(ctx, m)} WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [
            id,
          ])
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
        await this.trail(c, ctx, m, 'update', id, before, after);
        return after;
      })
      .catch((e: unknown) => this.mapDbError(e));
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
  ): Promise<RecordJson> {
    const col = m.table.columns.find((c) => c.field === move.field);
    if (!col) throw new DomainError('VALIDATION_FAILED', `${m.object.key} has no field "${move.field}"`);
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const beforeRow = (
        await c.query<Record<string, unknown>>(`SELECT * FROM ${this.table(ctx, m)} WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id])
      ).rows[0];
      if (!beforeRow) throw new DomainError('NOT_FOUND', `${m.object.labelSingular} ${id} does not exist`);
      if (Number(beforeRow['version']) !== expectedVersion || beforeRow[col.column] !== move.from)
        throw new DomainError('VERSION_CONFLICT', `${m.object.labelSingular} was changed by someone else; reload and try again`, {
          current: Number(beforeRow['version']),
        });
      const row = (
        await c.query<Record<string, unknown>>(
          `UPDATE ${this.table(ctx, m)} SET version = version + 1, updated_at = now(), updated_by = $2, ${ident(col.column)} = $3 WHERE id = $1 RETURNING *`,
          [id, JSON.stringify(ctx.actor), move.to],
        )
      ).rows[0];
      if (!row) throw new DomainError('INTERNAL', 'update returned no row');
      const after = this.toJson(m, row);
      await this.trail(c, ctx, m, 'update', id, this.toJson(m, beforeRow), after, move);
      return after;
    });
  }

  /** Soft delete: the row stays for audit and restore; it disappears from reads. */
  async delete(ctx: RecordContext, m: ObjectModel, id: string, expectedVersion: number): Promise<void> {
    await this.db.withTenant(ctx.tenantId, async (c) => {
      const beforeRow = (
        await c.query<Record<string, unknown>>(`SELECT * FROM ${this.table(ctx, m)} WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id])
      ).rows[0];
      if (!beforeRow) throw new DomainError('NOT_FOUND', `${m.object.labelSingular} ${id} does not exist`);
      if (Number(beforeRow['version']) !== expectedVersion)
        throw new DomainError('VERSION_CONFLICT', `${m.object.labelSingular} was changed by someone else; reload and try again`);
      await c.query(`UPDATE ${this.table(ctx, m)} SET deleted_at = now(), version = version + 1, updated_by = $2 WHERE id = $1`, [
        id,
        JSON.stringify(ctx.actor),
      ]);
      await this.trail(c, ctx, m, 'delete', id, this.toJson(m, beforeRow), null);
    });
  }

  /** SQL conditions for a query: filters, search and the caller's read restriction. */
  private conditions(m: ObjectModel, q: Pick<ListQuery, 'filter' | 'search' | 'restrict'>, params: unknown[]): string[] {
    const where: string[] = ['deleted_at IS NULL'];
    const col = (field: string): { column: string; type: string } => {
      const f = m.fields.find((x) => x.key === field);
      const c = m.table.columns.find((x) => x.field === field);
      if (!f || !c) throw new DomainError('VALIDATION_FAILED', `${m.object.key} has no field "${field}"`);
      return { column: c.column, type: f.type };
    };
    const like = (v: unknown): string => `%${String(v).replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    for (const fl of q.filter ?? []) {
      const { column, type } = col(fl.field);
      const c = ident(column);
      if (fl.op === 'isNull') {
        where.push(`${c} IS ${fl.value === false ? 'NOT ' : ''}NULL`);
        continue;
      }
      const value =
        type === 'money' && typeof fl.value === 'object' && fl.value !== null ? (fl.value as { amount?: unknown }).amount : fl.value;
      if (fl.op === 'in' || fl.op === 'notIn') {
        if (!Array.isArray(value)) throw new DomainError('VALIDATION_FAILED', `"${fl.op}" needs a list for ${fl.field}`);
        params.push(value);
        // "Is none of" keeps records with no value, as people expect.
        where.push(fl.op === 'in' ? `${c} = ANY($${params.length})` : `(${c} IS NULL OR NOT (${c} = ANY($${params.length})))`);
        continue;
      }
      if (fl.op === 'contains' || fl.op === 'notContains') {
        const negate = fl.op === 'notContains';
        if (type === 'multiSelect') {
          // One choice, or a list: any of them.
          params.push(Array.isArray(value) ? value.map(String) : [String(value)]);
          where.push(negate ? `NOT (coalesce(${c}, '{}') && $${params.length}::text[])` : `${c} && $${params.length}::text[]`);
        } else {
          params.push(like(value));
          where.push(negate ? `(${c} IS NULL OR ${c} NOT ILIKE $${params.length})` : `${c} ILIKE $${params.length}`);
        }
        continue;
      }
      const op = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[fl.op];
      params.push(value);
      where.push(fl.op === 'neq' ? `(${c} IS NULL OR ${c} <> $${params.length})` : `${c} ${op} $${params.length}`);
    }
    const words = (q.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
    if (words.length > 0) {
      const columns = m.fields.filter((f) => SEARCHABLE.has(f.type)).map((f) => ident(col(f.key).column));
      if (columns.length === 0) where.push('false');
      for (const w of words) {
        params.push(like(w));
        where.push(`(${columns.map((c) => `${c} ILIKE $${params.length}`).join(' OR ')})`);
      }
    }
    if (q.restrict) {
      const any: string[] = [];
      if (q.restrict.ownedBy !== undefined) {
        params.push(q.restrict.ownedBy);
        any.push(
          `(created_by->>'type' = 'user' AND created_by->>'id' = $${params.length})`,
          `(created_by->>'type' = 'agent' AND created_by->>'onBehalfOf' = $${params.length})`,
        );
      }
      if (q.restrict.ids.length > 0) {
        params.push(q.restrict.ids);
        any.push(`id = ANY($${params.length}::uuid[])`);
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
  async aggregate(
    ctx: RecordContext,
    m: ObjectModel,
    a: { readonly measure: 'count' | 'sum'; readonly field?: string; readonly filter: ListQuery['filter']; readonly exclude?: string },
  ): Promise<number | string | { amount: string; currency: string } | null> {
    const params: unknown[] = [];
    const where = this.conditions(m, { filter: a.filter ?? [] }, params);
    if (a.exclude !== undefined) {
      params.push(a.exclude);
      where.push(`id <> $${params.length}::uuid`);
    }
    const table = this.table(ctx, m);
    if (a.measure === 'count')
      return this.db.withTenant(ctx.tenantId, async (c) => {
        const r = await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE ${where.join(' AND ')}`, params);
        return Number(r.rows[0]?.n ?? 0);
      });
    const f = m.fields.find((x) => x.key === a.field);
    const col = m.table.columns.find((x) => x.field === a.field);
    if (!f || !col || !['integer', 'decimal', 'money'].includes(f.type))
      throw new DomainError('VALIDATION_FAILED', `${m.object.key} has no number or money field "${String(a.field)}" to add up`);
    const amount = ident(col.column);
    const currency = ident(`${col.column}_currency`);
    return this.db.withTenant(ctx.tenantId, async (c) => {
      if (f.type !== 'money') {
        const r = await c.query<{ s: string | null }>(
          `SELECT sum(${amount})::text AS s FROM ${table} WHERE ${where.join(' AND ')}`,
          params,
        );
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
    });
  }

  async count(
    ctx: RecordContext,
    m: ObjectModel,
    q: Pick<ListQuery, 'filter' | 'search' | 'restrict'> & { readonly groupBy?: string } = {},
  ): Promise<{ total: number; groups?: { value: string | null; count: number }[] }> {
    const params: unknown[] = [];
    const where = this.conditions(m, q, params);
    let group: string | undefined;
    if (q.groupBy !== undefined) {
      const f = m.fields.find((x) => x.key === q.groupBy);
      const c = m.table.columns.find((x) => x.field === q.groupBy);
      if (!f || !c) throw new DomainError('VALIDATION_FAILED', `${m.object.key} has no field "${q.groupBy}"`);
      if (!['select', 'status', 'boolean', 'relation', 'text'].includes(f.type))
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
  ): Promise<number[]> {
    if (queries.length === 0) return [];
    const params: unknown[] = [];
    const base = this.conditions(m, restrict !== undefined ? { restrict } : {}, params);
    const counts = queries.map((q, i) => {
      const own = this.conditions(
        m,
        { ...(q.filter !== undefined ? { filter: q.filter } : {}), ...(q.search !== undefined ? { search: q.search } : {}) },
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
    const key = m.object.titleField ?? m.fields.find((f) => f.type === 'text')?.key;
    const column = m.table.columns.find((x) => x.field === key)?.column;
    const params: unknown[] = [];
    const where = this.conditions(m, restrict !== undefined ? { restrict } : {}, params);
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

  async list(ctx: RecordContext, m: ObjectModel, q: ListQuery = {}): Promise<{ records: RecordJson[]; next?: string }> {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 500);
    const params: unknown[] = [];
    const where = this.conditions(m, q, params);
    const col = (field: string): { column: string } => {
      const c = m.table.columns.find((x) => x.field === field);
      if (!c || !m.fields.some((f) => f.key === field))
        throw new DomainError('VALIDATION_FAILED', `${m.object.key} has no field "${field}"`);
      return { column: c.column };
    };
    const order = [
      ...(q.sort ?? []).map((s) => `${ident(col(s.field).column)} ${s.direction === 'desc' ? 'DESC' : 'ASC'} NULLS LAST`),
      'created_at ASC',
      'id ASC',
    ];
    const offset = q.after !== undefined ? Number.parseInt(Buffer.from(q.after, 'base64url').toString('utf8'), 10) : 0;
    if (!Number.isSafeInteger(offset) || offset < 0) throw new DomainError('VALIDATION_FAILED', 'Invalid cursor');
    params.push(limit + 1, offset);
    const sql = `SELECT * FROM ${this.table(ctx, m)} WHERE ${where.join(' AND ')} ORDER BY ${order.join(', ')} LIMIT $${params.length - 1} OFFSET $${params.length}`;
    return this.db.withTenant(ctx.tenantId, async (c) => {
      const rows = (await c.query<Record<string, unknown>>(sql, params)).rows;
      const records = rows.slice(0, limit).map((r) => this.toJson(m, r));
      return rows.length > limit ? { records, next: Buffer.from(String(offset + limit)).toString('base64url') } : { records };
    });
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
