import { sql, type RawBuilder } from 'kysely';
import { tenantSchema, type Query, type TenantDatabase } from '@ew/platform/tenancy';
import type { ObjectModel } from '../domain/object-model';
import { closure, grouped, type SampleRow } from '../domain/sample-use';

/** A record as a conflict names it. */
export interface NamedRecord {
  readonly object: string;
  readonly id: string;
  readonly title: string;
}

/** A sample record that something a person entered is linked with. */
export interface UsedSample {
  readonly sample: NamedRecord;
  readonly by: NamedRecord;
}

/** What removing the sample data would do. */
export interface SamplePlan {
  /** Sample records by object. */
  readonly records: ReadonlyMap<string, readonly string[]>;
  /** How many were changed since they were loaded. */
  readonly changed: number;
  readonly used: readonly UsedSample[];
  /** The used records with the sample records they need, by object: what "keep" leaves in place. */
  readonly keep: ReadonlyMap<string, readonly string[]>;
}

type Models = ReadonlyMap<string, ObjectModel>;

const relationsOf = (m: ObjectModel): { column: string; target: string; parent: boolean }[] =>
  m.fields.flatMap((f) => {
    const column = m.table.columns.find((c) => c.field === f.key)?.column;
    return f.type === 'relation' && f.target !== undefined && column !== undefined
      ? [{ column, target: f.target, parent: f.parent === true }]
      : [];
  });

const titleOf = (m: ObjectModel): RawBuilder<string> => {
  const key = m.object.titleField ?? m.fields.find((f) => f.type === 'text')?.key;
  const column = m.table.columns.find((c) => c.field === key)?.column;
  return column === undefined ? sql<string>`''` : sql<string>`coalesce(${sql.id(column)}::text, '')`;
};

/** Which records are sample data (ADR 0045), and what else is linked with them. */
export class SampleRecords {
  constructor(private readonly db: TenantDatabase) {}

  /** List records just loaded, with the version they ended at. */
  async mark(tenantId: string, models: Models, records: ReadonlyMap<string, readonly string[]>): Promise<void> {
    await this.db.tx(tenantId, async (q) => {
      for (const [object, ids] of records) {
        const m = models.get(object);
        if (!m) continue;
        await sql`INSERT INTO ew.sample_records (tenant_id, record_id, object, version)
          SELECT ${tenantId}, id, ${object}, version FROM ${this.table(tenantId, m)} WHERE id = ANY(${ids}::uuid[])`.execute(q);
      }
    });
  }

  /** How many sample records there are, by object. */
  async counts(tenantId: string): Promise<ReadonlyMap<string, number>> {
    return this.db.tx(tenantId, async (q) => {
      const rows = await q
        .selectFrom('ew.sample_records')
        .select((eb) => ['object', eb.fn.countAll<string>().as('n')])
        .where('removed', '=', false)
        .groupBy('object')
        .execute();
      return new Map(rows.map((r) => [r.object, Number(r.n)]));
    });
  }

  /**
   * What removing would take and what is in the way: records people entered that link to sample
   * records, and sample records someone linked to a record people entered. Records of objects the
   * workspace no longer has (an uninstalled module) are left out.
   */
  async plan(tenantId: string, models: Models): Promise<SamplePlan> {
    return this.db.tx(tenantId, async (q) => {
      const listed = await q
        .selectFrom('ew.sample_records')
        .select(['record_id', 'object', 'version'])
        .where('removed', '=', false)
        .execute();
      const versions = new Map(listed.map((r) => [r.record_id, r.version]));
      const ids = grouped(
        listed.filter((r) => models.has(r.object)),
        (r) => r.object,
        (r) => r.record_id,
      );

      const rows = new Map<string, SampleRow>();
      let changed = 0;
      for (const [object, mine] of ids) {
        const m = models.get(object);
        if (!m) continue;
        for (const row of await this.sampleRows(q, tenantId, m, mine)) {
          rows.set(row.id, row);
          if (row.version !== versions.get(row.id)) changed += 1;
        }
      }
      const used = [
        ...(await this.linkedFromOutside(q, tenantId, models, ids, rows)),
        ...(await this.linkedToOutside(q, tenantId, models, rows)),
      ];
      return {
        records: byObject(rows.values()),
        changed,
        used,
        keep: byObject(closure(rows, new Set(used.map((u) => u.sample.id)))),
      };
    });
  }

  /** Take records off the list: they are ordinary records from now on. */
  async release(tenantId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.tx(tenantId, (q) =>
      q
        .deleteFrom('ew.sample_records')
        .where('record_id', 'in', [...ids])
        .execute(),
    );
  }

  /**
   * Note that every sample record of these objects is gone, and start their numbers again where no
   * other record, deleted or not, was ever given one.
   */
  async removed(tenantId: string, models: Models, objects: readonly string[]): Promise<void> {
    await this.db.tx(tenantId, async (q) => {
      await q
        .updateTable('ew.sample_records')
        .set({ removed: true })
        .where('object', 'in', [...objects])
        .where('removed', '=', false)
        .execute();
      for (const object of objects) {
        const m = models.get(object);
        if (!m?.fields.some((f) => f.sequence !== undefined)) continue;
        await sql`DELETE FROM ew.sequences
          WHERE starts_with(field, ${`field:${object}.`}) AND NOT EXISTS (
            SELECT 1 FROM ${this.table(tenantId, m)} r
             WHERE NOT EXISTS (SELECT 1 FROM ew.sample_records s WHERE s.record_id = r.id AND s.removed))`.execute(q);
      }
    });
  }

  private table(tenantId: string, m: ObjectModel): RawBuilder<unknown> {
    return sql`${sql.id(tenantSchema(tenantId), m.table.table)}`;
  }

  private async sampleRows(
    q: Query,
    tenantId: string,
    m: ObjectModel,
    ids: readonly string[],
  ): Promise<(SampleRow & { version: number })[]> {
    const links = relationsOf(m);
    const picked = links.map((l, i) => sql`, ${sql.id(l.column)} AS ${sql.id(`l${String(i)}`)}`);
    const { rows } = await sql<Record<string, unknown>>`
      SELECT id, version, ${titleOf(m)} AS title${sql.join(picked, sql``)} FROM ${this.table(tenantId, m)}
       WHERE id = ANY(${ids}::uuid[]) AND deleted_at IS NULL`.execute(q);
    return rows.map((r) => ({
      id: String(r['id']),
      object: m.object.key,
      title: String(r['title']),
      version: Number(r['version']),
      links: links.flatMap((l, i) => {
        const to = r[`l${String(i)}`];
        return typeof to === 'string' ? [{ id: to, object: l.target, parent: l.parent }] : [];
      }),
    }));
  }

  /** One record per sample record is enough to explain a conflict. */
  private async linkedFromOutside(
    q: Query,
    tenantId: string,
    models: Models,
    ids: ReadonlyMap<string, readonly string[]>,
    rows: ReadonlyMap<string, SampleRow>,
  ): Promise<UsedSample[]> {
    const out: UsedSample[] = [];
    for (const m of models.values()) {
      for (const link of relationsOf(m)) {
        const targets = ids.get(link.target);
        if (!targets) continue;
        const column = sql.id(link.column);
        const found = await sql<{ id: string; title: string; target: string }>`
          SELECT DISTINCT ON (${column}) id, ${titleOf(m)} AS title, ${column} AS target FROM ${this.table(tenantId, m)}
           WHERE ${column} = ANY(${targets}::uuid[]) AND deleted_at IS NULL AND NOT (id = ANY(${ids.get(m.object.key) ?? []}::uuid[]))`.execute(
          q,
        );
        for (const r of found.rows) {
          const sample = rows.get(r.target);
          if (sample) out.push({ sample: named(sample), by: { object: m.object.key, id: r.id, title: r.title } });
        }
      }
    }
    return out;
  }

  private async linkedToOutside(q: Query, tenantId: string, models: Models, rows: ReadonlyMap<string, SampleRow>): Promise<UsedSample[]> {
    const outside = [...rows.values()].flatMap((row) => row.links.filter((l) => !rows.has(l.id)).map((l) => ({ ...l, row })));
    const out: UsedSample[] = [];
    for (const [object, links] of grouped(
      outside,
      (l) => l.object,
      (l) => l,
    )) {
      const m = models.get(object);
      if (!m) continue;
      const by = grouped(
        links,
        (l) => l.id,
        (l) => l.row,
      );
      const found = await sql<{ id: string; title: string }>`
        SELECT id, ${titleOf(m)} AS title FROM ${this.table(tenantId, m)}
         WHERE id = ANY(${[...by.keys()]}::uuid[]) AND deleted_at IS NULL`.execute(q);
      for (const r of found.rows)
        for (const sample of by.get(r.id) ?? []) out.push({ sample: named(sample), by: { object, id: r.id, title: r.title } });
    }
    return out;
  }
}

const named = (r: SampleRow): NamedRecord => ({ object: r.object, id: r.id, title: r.title });

const byObject = (rows: Iterable<SampleRow>): Map<string, string[]> =>
  grouped(
    rows,
    (r) => r.object,
    (r) => r.id,
  );
