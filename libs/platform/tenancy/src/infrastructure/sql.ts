import { Kysely, PostgresDialect, type PostgresPool, type PostgresPoolClient, type Selectable } from 'kysely';
import pg, { type Pool, type PoolClient } from 'pg';
import type { DB } from './db-types';

/** Dates stay `YYYY-MM-DD` text: a calendar day has no time zone to shift it. */
pg.types.setTypeParser(pg.types.builtins.DATE, (v: string) => v);

/** The platform's fixed tables, typed from the migrations (`pnpm db:types`). */
export type Database = DB;
export type Query = Kysely<DB>;
/** A row of a fixed table as read: `TableRow<'ew.staff'>`. */
export type TableRow<T extends keyof DB> = Selectable<DB[T]>;

/**
 * A value for a `jsonb` column. Sent as JSON text, so arrays are stored as JSON arrays rather than
 * being turned into Postgres array literals by the driver.
 */
export function jsonb(value: unknown): string {
  return JSON.stringify(value);
}

export function kyselyForPool(pool: Pool): Query {
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
}

const bound = new WeakMap<PoolClient, Query>();

/**
 * A query builder on one connection that is already inside a transaction (opened by `withTenant`
 * or the owner's own), so every statement runs with that transaction's workspace setting. Kysely
 * never begins or ends a transaction here, and never releases the connection.
 */
export function kyselyOn(client: PoolClient): Query {
  let q = bound.get(client);
  if (!q) {
    // Only `query` passes through; `release` does nothing, since the transaction's owner releases.
    const connection = { query: client.query.bind(client), release: () => undefined } as unknown as PostgresPoolClient;
    const pool: PostgresPool = {
      connect: () => Promise.resolve(connection),
      end: () => Promise.resolve(),
      options: {},
    };
    q = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
    bound.set(client, q);
  }
  return q;
}
