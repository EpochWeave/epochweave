import { sql } from 'kysely';
import { jsonb, type TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, isCurrencyCode, isRecord } from '@ew/shared/utils';

/** One rate: 1 `from` is `rate` `to` on `day`. */
export interface RateRow {
  readonly from: string;
  readonly to: string;
  readonly day: string;
  readonly rate: string;
  /** "workspace" for a rate the workspace typed, else the provider ("frankfurter"). */
  readonly source: string;
  readonly note?: string;
}

/** Where published rates come from. */
export interface RateProvider {
  readonly name: string;
  /** Rates from `base` to each of `quotes` (every currency it has when empty), for the newest day it has (or `day`). */
  rates(base: string, quotes: readonly string[], day?: string): Promise<RateRow[]>;
}

/** A decimal as text without trailing zeros: "129.500000000000" -> "129.5". */
const plain = (v: string): string => (v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v);
const day = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

function checkPair(from: string, to: string): void {
  for (const c of [from, to]) if (!isCurrencyCode(c)) throw new DomainError('VALIDATION_FAILED', `${c} is not a currency`);
  if (from === to) throw new DomainError('VALIDATION_FAILED', 'A rate needs two different currencies');
}

/**
 * Exchange rates (ADR 0026): published rates shared by every workspace, and rates a workspace types
 * itself. The rate on a day is the newest on or before it; the database function `ew.fx_rate`
 * decides, so saves and reports agree.
 */
export class ExchangeRates {
  constructor(private readonly db: TenantDatabase) {}

  /** The rate from one currency to another on a day, or null when none is known. */
  async rate(tenantId: string, from: string, to: string, onDay: string): Promise<string | null> {
    if (from === to) return '1';
    const r = await this.db.tx(tenantId, (q) =>
      sql<{ r: string | null }>`SELECT ew.fx_rate(${from}, ${to}, ${onDay}::date, false)::text AS r`.execute(q),
    );
    const v = r.rows[0]?.r ?? null;
    return v === null ? null : plain(v);
  }

  /** Every currency with a rate to or from the base currency, fetched or typed, on or before a day. */
  async currencies(tenantId: string, base: string, onDay: string): Promise<string[]> {
    const r = await this.db.tx(tenantId, (q) =>
      sql<{ cur: string }>`
        SELECT DISTINCT cur FROM (
          SELECT CASE WHEN from_currency = ${base} THEN to_currency ELSE from_currency END AS cur FROM ew.exchange_rates
           WHERE (from_currency = ${base} OR to_currency = ${base}) AND day <= ${onDay}::date
          UNION
          SELECT CASE WHEN from_currency = ${base} THEN to_currency ELSE from_currency END FROM ew.tenant_rates
           WHERE (from_currency = ${base} OR to_currency = ${base}) AND day <= ${onDay}::date
        ) x ORDER BY cur`.execute(q),
    );
    return r.rows.map((x) => x.cur);
  }

  /** The newest rate of each currency to the base currency, with its day and source. */
  async latest(
    tenantId: string,
    base: string,
    currencies: readonly string[],
    onDay: string,
  ): Promise<(RateRow | { from: string; to: string; missing: true })[]> {
    if (currencies.length === 0) return [];
    const wanted = currencies.filter((x) => x !== base);
    // The newest of four candidates per currency: typed or published, direct or inverted.
    const r = await this.db.tx(tenantId, (q) =>
      sql<{ cur: string; rate: string | null; day: unknown; source: string | null; note: string | null }>`
        SELECT q.cur, best.rate::text AS rate, best.day, best.source, best.note
          FROM unnest(${wanted}::text[]) AS q(cur)
          LEFT JOIN LATERAL (
            SELECT * FROM (
              (SELECT t.rate, t.day, 'workspace' AS source, t.note, 0 AS pri FROM ew.tenant_rates t
                WHERE t.from_currency = q.cur AND t.to_currency = ${base} AND t.day <= ${onDay}::date ORDER BY t.day DESC LIMIT 1)
              UNION ALL
              (SELECT e.rate, e.day, e.source, NULL, 1 FROM ew.exchange_rates e
                WHERE e.from_currency = q.cur AND e.to_currency = ${base} AND e.day <= ${onDay}::date ORDER BY e.day DESC, e.fetched_at DESC LIMIT 1)
              UNION ALL
              (SELECT round(1 / t.rate, 12), t.day, 'workspace', t.note, 2 FROM ew.tenant_rates t
                WHERE t.from_currency = ${base} AND t.to_currency = q.cur AND t.day <= ${onDay}::date ORDER BY t.day DESC LIMIT 1)
              UNION ALL
              (SELECT round(1 / e.rate, 12), e.day, e.source, NULL, 3 FROM ew.exchange_rates e
                WHERE e.from_currency = ${base} AND e.to_currency = q.cur AND e.day <= ${onDay}::date ORDER BY e.day DESC, e.fetched_at DESC LIMIT 1)
            ) x ORDER BY x.day DESC, x.pri LIMIT 1
          ) best ON true
         ORDER BY q.cur`.execute(q),
    );
    return r.rows.map((row) =>
      row.rate === null
        ? { from: row.cur, to: base, missing: true as const }
        : {
            from: row.cur,
            to: base,
            day: day(row.day),
            rate: plain(row.rate),
            source: row.source ?? 'workspace',
            ...(row.note ? { note: row.note } : {}),
          },
    );
  }

  /** Rates of one pair, newest first: the workspace's and published ones. */
  async history(tenantId: string, from: string, to: string, limit = 60): Promise<RateRow[]> {
    checkPair(from, to);
    const r = await this.db.tx(tenantId, (q) =>
      sql<{ day: unknown; rate: string; source: string; note: string | null }>`
        SELECT day, rate::text AS rate, source, note FROM (
          SELECT day, rate, 'workspace' AS source, note, 0 AS pri FROM ew.tenant_rates WHERE from_currency = ${from} AND to_currency = ${to}
          UNION ALL
          SELECT day, rate, source, NULL, 1 FROM ew.exchange_rates WHERE from_currency = ${from} AND to_currency = ${to}
          UNION ALL
          SELECT day, round(1 / rate, 12), 'workspace', note, 2 FROM ew.tenant_rates WHERE from_currency = ${to} AND to_currency = ${from}
          UNION ALL
          SELECT day, round(1 / rate, 12), source, NULL, 3 FROM ew.exchange_rates WHERE from_currency = ${to} AND to_currency = ${from}
        ) x ORDER BY day DESC, pri LIMIT ${Math.min(Math.max(limit, 1), 400)}`.execute(q),
    );
    return r.rows.map((row) => ({
      from,
      to,
      day: day(row.day),
      rate: plain(row.rate),
      source: row.source,
      ...(row.note ? { note: row.note } : {}),
    }));
  }

  /** Type a rate for a day; it wins over the published rate of that day. */
  async set(
    tenantId: string,
    input: { from: string; to: string; day: string; rate: string; note?: string },
    actor: unknown,
  ): Promise<RateRow> {
    checkPair(input.from, input.to);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day))
      throw new DomainError('VALIDATION_FAILED', 'The day is a date (YYYY-MM-DD)', { field: 'day' });
    if (!/^\d{1,18}(\.\d{1,12})?$/.test(input.rate) || Number(input.rate) <= 0)
      throw new DomainError('VALIDATION_FAILED', 'A rate is a number above zero with up to 12 decimals', { field: 'rate' });
    const typed = { rate: input.rate, note: input.note ?? null, set_by: jsonb(actor) };
    await this.db.tx(tenantId, (q) =>
      q
        .insertInto('ew.tenant_rates')
        .values({ tenant_id: tenantId, from_currency: input.from, to_currency: input.to, day: input.day, ...typed })
        .onConflict((oc) =>
          oc.columns(['tenant_id', 'from_currency', 'to_currency', 'day']).doUpdateSet({ ...typed, set_at: sql<Date>`now()` }),
        )
        .execute(),
    );
    return {
      from: input.from,
      to: input.to,
      day: input.day,
      rate: plain(input.rate),
      source: 'workspace',
      ...(input.note ? { note: input.note } : {}),
    };
  }

  /** Remove a typed rate; the published rate of that day applies again. */
  async remove(tenantId: string, from: string, to: string, onDay: string): Promise<boolean> {
    const r = await this.db.tx(tenantId, (q) =>
      q
        .deleteFrom('ew.tenant_rates')
        .where('from_currency', '=', from)
        .where('to_currency', '=', to)
        .where('day', '=', onDay)
        .executeTakeFirst(),
    );
    return r.numDeletedRows > 0n;
  }

  /**
   * Every rate the workspace can use, in memory, for runs that must not touch the database per
   * value (scenarios). Same rule as `ew.fx_rate`.
   */
  async snapshot(tenantId: string): Promise<(from: string, to: string, onDay: string) => string | null> {
    const rows = (
      await this.db.tx(tenantId, (q) =>
        sql<{ f: string; t: string; day: unknown; rate: string; pri: number }>`
          SELECT from_currency AS f, to_currency AS t, day, rate::text AS rate, 0 AS pri FROM ew.tenant_rates
          UNION ALL SELECT from_currency, to_currency, day, rate::text, 1 FROM ew.exchange_rates
          ORDER BY day DESC, pri LIMIT 50000`.execute(q),
      )
    ).rows.map((r) => ({ ...r, day: day(r.day) }));
    return (from, to, onDay) => {
      if (from === to) return '1';
      const direct = rows.find((r) => r.f === from && r.t === to && r.day <= onDay);
      const inverse = rows.find((r) => r.f === to && r.t === from && r.day <= onDay);
      if (direct && (!inverse || direct.day >= inverse.day)) return plain(direct.rate);
      return inverse ? plain((1 / Number(inverse.rate)).toFixed(12)) : null;
    };
  }

  // --- The fetcher's side: shared rates, written with the owner role ---------------------------

  /** Base currencies and other currencies used by any workspace. */
  async inUse(): Promise<{ bases: string[]; currencies: string[] }> {
    const tenants = await this.db.systemDb.selectFrom('ew.tenants').select('settings').execute();
    const bases = new Set<string>();
    const currencies = new Set<string>();
    for (const row of tenants) {
      const loc = isRecord(row.settings) && isRecord(row.settings['locale']) ? row.settings['locale'] : {};
      const base = typeof loc['baseCurrency'] === 'string' ? loc['baseCurrency'] : 'USD';
      bases.add(base);
      currencies.add(base);
      if (Array.isArray(loc['currencies'])) for (const c of loc['currencies']) if (typeof c === 'string') currencies.add(c);
    }
    return { bases: [...bases].sort(), currencies: [...currencies].sort() };
  }

  /** Store published rates; a rate already stored for that day and source is replaced. */
  async store(rows: readonly RateRow[]): Promise<number> {
    const ok = rows.filter((r) => isCurrencyCode(r.from) && isCurrencyCode(r.to) && r.from !== r.to && Number(r.rate) > 0);
    if (ok.length === 0) return 0;
    await this.db.systemDb
      .insertInto('ew.exchange_rates')
      .values(ok.map((r) => ({ from_currency: r.from, to_currency: r.to, day: r.day, source: r.source, rate: r.rate })))
      .onConflict((oc) =>
        oc
          .columns(['from_currency', 'to_currency', 'day', 'source'])
          .doUpdateSet((eb) => ({ rate: eb.ref('excluded.rate'), fetched_at: sql<Date>`now()` })),
      )
      .execute();
    return ok.length;
  }

  /** The newest day any published rate was fetched for, or null. */
  async newestFetchedDay(): Promise<string | null> {
    const r = await this.db.systemDb
      .selectFrom('ew.exchange_rates')
      .select((eb) => eb.fn.max('day').as('d'))
      .executeTakeFirst();
    const d = r?.d;
    return d === null || d === undefined ? null : day(d);
  }
}

/**
 * Fetch published rates from each base currency in use to every currency the provider has: one
 * request per base currency, never one per workspace, currency or record. Any currency then works
 * without setting it up first.
 */
export async function refreshRates(
  rates: ExchangeRates,
  provider: RateProvider,
  only?: { bases: readonly string[] },
): Promise<{ stored: number; failed: string[] }> {
  const bases = only?.bases ?? (await rates.inUse()).bases;
  let stored = 0;
  const failed: string[] = [];
  for (const base of bases) {
    try {
      stored += await rates.store(await provider.rates(base, []));
    } catch {
      failed.push(base);
    }
  }
  return { stored, failed };
}

/**
 * Frankfurter (frankfurter.dev): free, no key, open source and self-hostable; blends reference
 * rates published by central banks. `GET /v2/rates?base=USD&quotes=KES,EUR` returns
 * `[{ date, base, quote, rate }]`.
 */
export class FrankfurterProvider implements RateProvider {
  readonly name = 'frankfurter';
  constructor(
    private readonly baseUrl = 'https://api.frankfurter.dev',
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 15_000,
  ) {}

  async rates(base: string, quotes: readonly string[], onDay?: string): Promise<RateRow[]> {
    const url = new URL('/v2/rates', this.baseUrl);
    url.searchParams.set('base', base);
    if (quotes.length > 0) url.searchParams.set('quotes', quotes.join(','));
    if (onDay !== undefined) url.searchParams.set('date', onDay);
    const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(this.timeoutMs), headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`Frankfurter answered ${String(res.status)} for ${base}`);
    const body: unknown = await res.json();
    if (!Array.isArray(body)) throw new Error('Frankfurter sent an unexpected answer');
    const out: RateRow[] = [];
    for (const row of body) {
      if (!isRecord(row)) continue;
      const { date, base: b, quote, rate } = row;
      if (typeof date !== 'string' || typeof b !== 'string' || typeof quote !== 'string' || typeof rate !== 'number' || !(rate > 0))
        continue;
      const text = Number.isInteger(rate) ? String(rate) : rate.toFixed(12);
      out.push({ from: b.toUpperCase(), to: quote.toUpperCase(), day: date.slice(0, 10), rate: plain(text), source: this.name });
    }
    return out;
  }
}
