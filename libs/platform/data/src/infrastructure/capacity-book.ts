import { sql, type RawBuilder } from 'kysely';
import { tenantSchema, type Query, type TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, type Clock } from '@ew/shared/utils';
import type { CapacityModel, Period, Shortage, TakenField } from '../domain/capacity';
import type { ObjectModel } from '../domain/object-model';

/** How much of a resource is there, taken at the busiest moment of a period, and left. */
export interface FreeResource {
  readonly resource: string;
  readonly limit: number;
  readonly taken: number;
  readonly free: number;
}

/** The records whose claims are meant: taking records themselves, or records those are part of. */
export interface Claimants {
  readonly side: 'holder' | 'parent';
  readonly ids: readonly string[];
}

/** Counts what is taken of things that can run out (ADR 0049). */
export class CapacityBook {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock,
  ) {}

  /**
   * What records take too much of, after they were saved in this transaction. The resources stay locked
   * until it ends, so of two saves that take from the same thing the second counts the first.
   */
  async shortages(
    tenantId: string,
    c: CapacityModel,
    claimants: Claimants,
    timeZone: string,
  ): Promise<{ readonly period: Period; readonly short: readonly Shortage[] } | undefined> {
    return this.db.tx(tenantId, async (q) => {
      if (claimants.side === 'holder' && c.parent)
        // Their period and status are the parent's: nobody moves those until this save is done.
        await sql`SELECT p.id FROM ${table(tenantId, c.parent.model)} p
          WHERE p.id IN (SELECT ${column(c.holder, c.parent.via)} FROM ${table(tenantId, c.holder)} WHERE id = ANY(${claimants.ids}::uuid[]))
          ORDER BY p.id FOR NO KEY UPDATE OF p`.execute(q);
      const mine = this.claims(tenantId, c, timeZone, { only: claimants });
      const { rows } = await sql<{ resource: string; starts: string | null; ends: string | null }>`
        SELECT resource, ${asText(c, sql`min(min(starts)) OVER ()`)} AS starts, ${asText(c, sql`max(max(ends)) OVER ()`)} AS ends
          FROM (${mine}) mine GROUP BY resource`.execute(q);
      const [first] = rows;
      if (!first) return undefined;
      const period = { from: first.starts, to: first.ends };
      const ids = rows.map((r) => r.resource);
      const limits = await this.limits(q, tenantId, c, ids, true);
      const taken = await this.taken(q, c, this.claims(tenantId, c, timeZone), ids, period);
      const over = ids.filter((id) => (taken.get(id) ?? 0) > (limits.get(id)?.limit ?? 0));
      if (over.length === 0) return undefined;
      const wanted = await this.taken(q, c, mine, over, period);
      const short = over.map((id) => {
        const { limit = 0, title = '' } = limits.get(id) ?? {};
        const own = wanted.get(id) ?? 0;
        return { resource: id, title, limit, wanted: own, free: limit - ((taken.get(id) ?? 0) - own) };
      });
      return { period, short };
    });
  }

  /** What is free of each resource throughout a period, leaving out what one record takes itself. */
  async free(
    tenantId: string,
    c: CapacityModel,
    ids: readonly string[],
    period: Period,
    timeZone: string,
    except?: Claimants,
  ): Promise<FreeResource[]> {
    return this.db.tx(tenantId, async (q) => {
      const limits = await this.limits(q, tenantId, c, ids, false);
      const taken = await this.taken(q, c, this.claims(tenantId, c, timeZone, except ? { except } : {}), ids, period);
      return [...limits].map(([resource, { limit }]) => {
        const all = taken.get(resource) ?? 0;
        return { resource, limit, taken: all, free: limit - all };
      });
    });
  }

  private async limits(
    q: Query,
    tenantId: string,
    c: CapacityModel,
    ids: readonly string[],
    hold: boolean,
  ): Promise<Map<string, { limit: number; title: string }>> {
    const { model, limit } = c.resource;
    const title = model.object.titleField;
    const { rows } = await sql<{ id: string; limit: string | null; title: string | null }>`
      SELECT id, ${limit === undefined ? sql`'1'` : column(model, limit)} AS "limit", ${title === undefined ? sql`NULL` : sql`${column(model, title)}::text`} AS title
        FROM ${table(tenantId, model)} WHERE id = ANY(${ids}::uuid[]) AND deleted_at IS NULL
       ORDER BY id ${hold ? sql`FOR NO KEY UPDATE` : sql``}`.execute(q);
    return new Map(rows.map((r) => [r.id, { limit: Number(r.limit ?? 0), title: r.title ?? '' }]));
  }

  /**
   * The most that is taken at one moment of the period, per resource. What is taken only grows when
   * something starts, so the starts are the only moments to look at.
   */
  private async taken(
    q: Query,
    c: CapacityModel,
    claims: RawBuilder<unknown>,
    ids: readonly string[],
    period: Period,
  ): Promise<Map<string, number>> {
    const type = sql.raw(c.timed ? 'timestamptz' : 'date');
    const from = sql`coalesce(${period.from}::${type}, '-infinity')`;
    const to = sql`coalesce(${period.to}::${type}, 'infinity')`;
    const after = sql.raw(c.timed ? '>' : '>=');
    const { rows } = await sql<{ resource: string; taken: string }>`
      WITH claims AS (${claims}),
      meeting AS MATERIALIZED (
        SELECT resource, quantity, greatest(starts, ${from}) AS starts, ends FROM claims
         WHERE resource = ANY(${ids}::uuid[]) AND ends ${after} ${from} AND ${to} ${after} starts
      )
      SELECT resource, max(together) AS taken FROM (
        SELECT at.resource, (SELECT sum(m.quantity) FROM meeting m
                              WHERE m.resource = at.resource AND m.starts <= at.starts AND m.ends ${after} at.starts) AS together
          FROM (SELECT DISTINCT resource, starts FROM meeting) at
      ) moments GROUP BY resource`.execute(q);
    return new Map(rows.map((r) => [r.resource, Number(r.taken)]));
  }

  /** Every record that counts: what it takes, how much, and from when to when. */
  private claims(
    tenantId: string,
    c: CapacityModel,
    timeZone: string,
    of: { readonly only?: Claimants; readonly except?: Claimants } = {},
  ): RawBuilder<unknown> {
    const among = (x: Claimants): RawBuilder<unknown> => sql`${sql.id(x.side === 'holder' ? 'h' : 'p', 'id')} = ANY(${x.ids}::uuid[])`;
    const at = (f: TakenField): RawBuilder<unknown> =>
      f.linked && c.parent ? sql`p.${column(c.parent.model, f.key)}` : sql`h.${column(c.holder, f.key)}`;
    const now = this.clock.now().toISOString();
    const today = c.timed ? sql`${now}::timestamptz` : sql`(${now}::timestamptz AT TIME ZONE ${timeZone})::date`;
    const { status } = c;
    const end = sql`coalesce(${at(c.to)}, 'infinity')`;
    const ends =
      status && status.open.length > 0
        ? sql`CASE WHEN ${at(status.field)} = ANY(${status.open}) THEN greatest(${end}, ${today}) ELSE ${end} END`
        : end;
    return sql`SELECT h.${column(c.holder, c.resource.via)} AS resource,
        ${c.quantity === undefined ? sql`1` : sql`coalesce(h.${column(c.holder, c.quantity)}, 0)`} AS quantity,
        coalesce(${at(c.from)}, '-infinity') AS starts, ${ends} AS ends
      FROM ${table(tenantId, c.holder)} h
      ${c.parent ? sql`JOIN ${table(tenantId, c.parent.model)} p ON p.id = h.${column(c.holder, c.parent.via)} AND p.deleted_at IS NULL` : sql``}
      WHERE h.deleted_at IS NULL AND h.${column(c.holder, c.resource.via)} IS NOT NULL
      ${status ? sql`AND ${at(status.field)} = ANY(${status.counts})` : sql``}
      ${of.only ? sql`AND ${among(of.only)}` : sql``}
      ${of.except ? sql`AND NOT ${among(of.except)}` : sql``}`;
  }
}

const table = (tenantId: string, m: ObjectModel): RawBuilder<unknown> => sql`${sql.id(tenantSchema(tenantId), m.table.table)}`;

function column(m: ObjectModel, field: string): RawBuilder<unknown> {
  const found = m.table.columns.find((c) => c.field === field)?.column;
  if (found === undefined) throw new DomainError('INTERNAL', `${m.object.key} has no column for "${field}"`);
  return sql`${sql.id(found)}`;
}

/** A date or date-time as text, nothing for an open end. */
const asText = (c: CapacityModel, value: RawBuilder<unknown>): RawBuilder<unknown> =>
  sql`CASE WHEN isfinite(${value}) THEN to_char(${value}${c.timed ? sql` AT TIME ZONE 'UTC'` : sql``}, ${c.timed ? 'YYYY-MM-DD"T"HH24:MI:SS"Z"' : 'YYYY-MM-DD'}) END`;
