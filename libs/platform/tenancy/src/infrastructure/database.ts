import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, type PoolClient } from 'pg';
import { DomainError } from '@ew/shared/utils';
import { ident, tenantSchema } from '../domain/identifiers';
import { PLATFORM_MIGRATIONS, type Migration } from './platform-migrations';
import { kyselyForPool, kyselyOn, type Query } from './sql';

/**
 * Limits that keep one stuck request from holding a connection or a lock for good. A statement
 * runs at most a minute; a transaction left open and idle is ended by the server. The owner pool
 * has no statement limit because migrations wait on an advisory lock and can rewrite large tables.
 */
const CONNECT_TIMEOUT_MS = 10_000;
const APP_STATEMENT_TIMEOUT_MS = 60_000;
const IDLE_IN_TRANSACTION_MS = 60_000;
const OWNER_IDLE_IN_TRANSACTION_MS = 5 * 60_000;

/**
 * Two connection pools with different powers:
 * - owner: runs migrations, metadata-driven DDL and system work that spans workspaces, so it must
 *   see past row-level security (`checkOwnerLogin`); never used for a workspace's own data access;
 * - app: the runtime role (no BYPASSRLS); every query runs inside `withTenant`, so row-level
 *   security applies to it.
 */
export class TenantDatabase {
  private readonly current = new AsyncLocalStorage<Joined>();
  /** Typed queries on the owner pool: platform-wide reads and system writes, outside any workspace. */
  readonly ownerDb: Query;
  /** Typed queries on the runtime pool; workspace data goes through `tx` instead. */
  readonly appDb: Query;

  constructor(
    readonly owner: Pool,
    readonly app: Pool,
    /**
     * An idle pooled connection failed (the server restarted, failed over or ended it). The pool
     * has already dropped it and opens a new one when needed. Without a listener, node-postgres
     * raises this as an unhandled error and the process stops.
     */
    onIdleError: (e: Error) => void = (e) => {
      process.emitWarning(`An idle database connection was closed: ${e.message}`, 'DatabaseWarning');
    },
  ) {
    owner.on('error', onIdleError);
    app.on('error', onIdleError);
    this.ownerDb = kyselyForPool(owner);
    this.appDb = kyselyForPool(app);
  }

  static fromUrls(ownerUrl: string, appUrl: string): TenantDatabase {
    return new TenantDatabase(
      new Pool({
        connectionString: ownerUrl,
        max: 4,
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
        idle_in_transaction_session_timeout: OWNER_IDLE_IN_TRANSACTION_MS,
      }),
      new Pool({
        connectionString: appUrl,
        max: 20,
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
        statement_timeout: APP_STATEMENT_TIMEOUT_MS,
        idle_in_transaction_session_timeout: IDLE_IN_TRANSACTION_MS,
      }),
    );
  }

  async close(): Promise<void> {
    await Promise.all([this.owner.end(), this.app.end()]);
  }

  /**
   * Refuse an owner login that row-level security applies to. Workspace tables force it on their owner
   * too, so work that spans workspaces would find no rows and raise no error.
   */
  async checkOwnerLogin(): Promise<void> {
    const { rows } = await this.owner.query<{ login: string; reaches: boolean }>(
      'SELECT quote_ident(rolname) AS login, rolsuper OR rolbypassrls AS reaches FROM pg_roles WHERE rolname = current_user',
    );
    if (rows[0]?.reaches === true) return;
    const login = rows[0]?.login ?? 'in DATABASE_OWNER_URL';
    throw new Error(
      `The owner database login ${login} is held back by row-level security, so events, invitations and schedules would stop ` +
        `without an error. As the database superuser, run: ALTER ROLE ${login} BYPASSRLS`,
    );
  }

  /** Apply platform migrations not yet applied, in order, each in its own transaction. */
  async migrate(migrations: readonly Migration[] = PLATFORM_MIGRATIONS): Promise<string[]> {
    const c = await this.owner.connect();
    try {
      await c.query(
        'CREATE TABLE IF NOT EXISTS public.ew_schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
      );
      await c.query('SELECT pg_advisory_lock(7465746)');
      const done = new Set((await c.query<{ id: string }>('SELECT id FROM public.ew_schema_migrations')).rows.map((r) => r.id));
      const applied: string[] = [];
      for (const m of migrations) {
        if (done.has(m.id)) continue;
        await c.query('BEGIN');
        try {
          await c.query(m.sql);
          await c.query('INSERT INTO public.ew_schema_migrations (id) VALUES ($1)', [m.id]);
          await c.query('COMMIT');
          applied.push(m.id);
        } catch (e) {
          await c.query('ROLLBACK');
          throw e;
        }
      }
      return applied;
    } finally {
      await c.query('SELECT pg_advisory_unlock(7465746)').catch(() => undefined);
      c.release();
    }
  }

  /** Create a workspace: its row and its own schema for records, usable by the runtime role. */
  async provisionTenant(tenantId: string, name: string): Promise<void> {
    const schema = ident(tenantSchema(tenantId));
    const c = await this.owner.connect();
    try {
      await c.query('BEGIN');
      await c.query('INSERT INTO ew.tenants (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [tenantId, name]);
      await c.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
      await c.query(`GRANT USAGE ON SCHEMA ${schema} TO ew_app`);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  /**
   * Copy a workspace's rows into another (ADR 0029): every table of the source schema that the target
   * schema also has, by the columns both have, plus the given `ew.*` tables re-keyed to the target.
   * Runs as the runtime role in one transaction, under row-level security for `ew.*` rows. Returns
   * the number of rows copied per table.
   */
  async copyTenantRows(
    from: string,
    to: string,
    options: { readonly records: boolean; readonly ewTables: readonly string[]; readonly maxRecords: number },
  ): Promise<Record<string, number>> {
    const src = tenantSchema(from);
    const dst = tenantSchema(to);
    const c = await this.app.connect();
    const out: Record<string, number> = {};
    try {
      await c.query('BEGIN');
      if (options.records) {
        let tables = (
          await c.query<{ table_name: string }>(
            `SELECT s.table_name FROM information_schema.tables s
               JOIN information_schema.tables d ON d.table_name = s.table_name AND d.table_schema = $2
              WHERE s.table_schema = $1 AND s.table_type = 'BASE TABLE' ORDER BY s.table_name`,
            [src, dst],
          )
        ).rows.map((r) => r.table_name);
        // Referenced tables first (a line after its document); a table referring to itself is fine in one statement.
        const refs = (
          await c.query<{ child: string; parent: string }>(
            `SELECT DISTINCT cl.relname AS child, pl.relname AS parent
               FROM pg_constraint k
               JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_namespace cn ON cn.oid = cl.relnamespace
               JOIN pg_class pl ON pl.oid = k.confrelid
              WHERE k.contype = 'f' AND cn.nspname = $1 AND cl.oid <> pl.oid`,
            [dst],
          )
        ).rows;
        tables = dependencyOrder(tables, refs);
        // Record tables carry tenant_id under row-level security: read as the source, write as the target.
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [from]);
        let total = 0;
        for (const t of tables) {
          const n = Number((await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${ident(src)}.${ident(t)}`)).rows[0]?.n ?? 0);
          total += n;
        }
        if (total > options.maxRecords) {
          throw new DomainError(
            'CONFLICT',
            `This workspace has ${total} records, more than ${options.maxRecords} can be copied; make an empty sandbox`,
            {
              records: total,
            },
          );
        }
        for (const t of tables) {
          const cols = (
            await c.query<{ column_name: string }>(
              `SELECT s.column_name FROM information_schema.columns s
                 JOIN information_schema.columns d ON d.column_name = s.column_name AND d.table_schema = $2 AND d.table_name = $3
                WHERE s.table_schema = $1 AND s.table_name = $3 AND s.is_generated = 'NEVER' AND d.is_generated = 'NEVER'
                ORDER BY s.ordinal_position`,
              [src, dst, t],
            )
          ).rows.map((r) => ident(r.column_name));
          if (cols.length === 0) continue;
          const list = cols.join(', ');
          // Through a temporary table, so each side is read and written under its own tenant.
          await c.query("SELECT set_config('app.tenant_id', $1, true)", [from]);
          await c.query(`CREATE TEMP TABLE ew_copy ON COMMIT DROP AS SELECT ${list} FROM ${ident(src)}.${ident(t)}`);
          if (cols.includes(ident('tenant_id'))) await c.query('UPDATE ew_copy SET tenant_id = $1', [to]);
          await c.query("SELECT set_config('app.tenant_id', $1, true)", [to]);
          const r = await c.query(`INSERT INTO ${ident(dst)}.${ident(t)} (${list}) SELECT ${list} FROM ew_copy`);
          await c.query('DROP TABLE ew_copy');
          out[t] = r.rowCount ?? 0;
        }
      }
      // ew.* rows are tenant-keyed under forced row-level security: read as the source, write as the target.
      for (const t of options.ewTables) {
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [from]);
        const rows = (await c.query<Record<string, unknown>>(`SELECT * FROM ew.${ident(t)} WHERE tenant_id = $1`, [from])).rows;
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [to]);
        for (const row of rows) {
          const keys = Object.keys(row);
          const values = keys.map((k) => (k === 'tenant_id' ? to : row[k]));
          await c.query(
            `INSERT INTO ew.${ident(t)} (${keys.map(ident).join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
            values,
          );
        }
        out[`ew.${t}`] = rows.length;
      }
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  /**
   * Remove a workspace: every `ew.*` row it owns, its schema and its tenant row. Used for sandboxes
   * (ADR 0029) and deleted workspaces (ADR 0034). Like provisioning, this is schema work, so it runs
   * as the owner; rows are deleted in passes so foreign keys between tables do not matter.
   *
   * Append-only evidence about the workspace (the staff action log) is kept. Its rows still point at
   * the tenant row, which then stays as a tombstone: its name and `purged_at`, nothing else.
   */
  async dropTenant(tenantId: string): Promise<void> {
    const schema = tenantSchema(tenantId);
    const c = await this.owner.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      let pending = (
        await c.query<{ table_name: string }>(
          `SELECT c.table_name FROM information_schema.columns c
             JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
            WHERE c.table_schema = 'ew' AND c.column_name = 'tenant_id' AND c.table_name <> 'sandboxes'`,
        )
      ).rows.map((r) => r.table_name);
      await c.query("SELECT set_config('ew.dropping_tenant', $1, true)", [tenantId]);
      // Its files go from object storage once this commits (ADR 0046).
      // Not before the last upload link it gave out has expired.
      await c.query("INSERT INTO ew.file_removals (prefix, due_at) VALUES ($1, now() + interval '20 minutes')", [`${tenantId}/`]);
      for (let pass = 0; pending.length > 0; pass++) {
        if (pass > pending.length + 2) throw new Error(`Could not delete the rows of ${pending.join(', ')}`);
        const left: string[] = [];
        for (const t of pending) {
          await c.query('SAVEPOINT drop_rows');
          try {
            await c.query(`DELETE FROM ew.${ident(t)} WHERE tenant_id = $1`, [tenantId]);
            await c.query('RELEASE SAVEPOINT drop_rows');
          } catch (e) {
            const code = (e as { code?: string }).code;
            if (code !== '23503' && code !== '42501') throw e;
            await c.query('ROLLBACK TO SAVEPOINT drop_rows');
            // 42501: an append-only table refused; its rows are evidence and stay.
            if (code === '23503') left.push(t);
          }
        }
        pending = left;
      }
      await c.query('DELETE FROM ew.sandboxes WHERE tenant_id = $1', [tenantId]);
      await c.query(`DROP SCHEMA IF EXISTS ${ident(schema)} CASCADE`);
      await c.query('SAVEPOINT drop_tenant');
      try {
        await c.query('DELETE FROM ew.tenants WHERE id = $1', [tenantId]);
      } catch (e) {
        if ((e as { code?: string }).code !== '23503') throw e;
        await c.query('ROLLBACK TO SAVEPOINT drop_tenant');
        await c.query(
          `UPDATE ew.tenants SET purged_at = now(), settings = '{}'::jsonb, logo = NULL, logo_type = NULL, deletion_requested_at = NULL,
             deletion_due_at = NULL, deletion_requested_by = NULL, suspended_at = NULL, suspended_reason = NULL
           WHERE id = $1`,
          [tenantId],
        );
      }
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  /** One transaction as the runtime role inside the workspace (row-level security), with typed queries. */
  tx<T>(tenantId: string, fn: (q: Query, client: PoolClient) => Promise<T>): Promise<T> {
    return this.withTenant(tenantId, (c) => fn(kyselyOn(c), c));
  }

  /** One transaction on the owner pool, for system work that spans workspaces. */
  ownerTx<T>(fn: (q: Query, client: PoolClient) => Promise<T>): Promise<T> {
    return this.transaction(this.owner, fn);
  }

  /**
   * One transaction as the runtime role outside any workspace: for the platform-wide tables it may
   * touch (accounts, sessions), never for workspace data.
   */
  appTx<T>(fn: (q: Query, client: PoolClient) => Promise<T>): Promise<T> {
    return this.transaction(this.app, fn);
  }

  private async transaction<T>(pool: Pool, fn: (q: Query, client: PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(kyselyOn(c), c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  /**
   * One transaction for everything `fn` does in the workspace, however many commands it runs
   * (ADR 0045): each `withTenant` or `tx` for this tenant joins it, and all of it commits or none
   * does. An error in any part refuses the whole, even when the caller caught it. With
   * `holdEvents`, writers leave the outbox alone, so nothing that listens to events starts. It
   * holds its row locks until it ends, so it is for work with an end in sight. Inside another joined
   * transaction it is part of that one, and keeps its choice about events.
   */
  joined<T>(tenantId: string, options: { readonly holdEvents: boolean }, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.joins(tenantId)) return this.withTenant(tenantId, fn);
    return this.withTenant(tenantId, async (client) => {
      const joined: Joined = { tenantId, client, holdEvents: options.holdEvents, failure: undefined };
      const out = await this.current.run(joined, () => fn(client));
      if (joined.failure) throw joined.failure.error;
      return out;
    });
  }

  /** Whether work in the workspace is part of a joined transaction now. */
  joins(tenantId: string): boolean {
    return this.current.getStore()?.tenantId === tenantId;
  }

  /**
   * Typed queries as the runtime role, on the connection of the joined transaction if the workspace's
   * work is part of one. A save that waited for a second connection while holding its first could wait
   * for other saves that do the same.
   */
  appDbFor(tenantId: string): Query {
    const joined = this.current.getStore();
    return joined?.tenantId === tenantId ? kyselyOn(joined.client) : this.appDb;
  }

  /** Run `fn` outside the joined transaction it is called in, for writes that must last if that one is undone. */
  apart<T>(fn: () => Promise<T>): Promise<T> {
    return this.current.exit(fn);
  }

  /** Whether writes in the workspace must not leave events now (see `joined`). */
  holdsEvents(tenantId: string): boolean {
    const joined = this.current.getStore();
    return joined?.tenantId === tenantId && joined.holdEvents;
  }

  /**
   * Run `fn` in one transaction as the runtime role with the tenant set, so row-level security
   * limits every statement to this tenant. Commits when `fn` resolves, rolls back when it throws.
   */
  async withTenant<T>(tenantId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    tenantSchema(tenantId); // validates the id
    const joined = this.current.getStore();
    if (joined?.tenantId === tenantId) {
      try {
        return await fn(joined.client);
      } catch (error) {
        joined.failure ??= { error };
        throw error;
      }
    }
    const c = await this.app.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
}

/** The transaction that the workspace's work joins, for the asynchronous context it was opened in. */
interface Joined {
  readonly tenantId: string;
  readonly client: PoolClient;
  readonly holdEvents: boolean;
  failure: { readonly error: unknown } | undefined;
}

/** Tables in an order where every table comes after the ones it refers to; any cycle keeps its given order at the end. */
export function dependencyOrder(tables: readonly string[], refs: readonly { child: string; parent: string }[]): string[] {
  const set = new Set(tables);
  const needs = new Map(tables.map((t) => [t, new Set(refs.filter((r) => r.child === t && set.has(r.parent)).map((r) => r.parent))]));
  const out: string[] = [];
  const done = new Set<string>();
  let progress = true;
  while (progress) {
    progress = false;
    for (const t of tables) {
      if (done.has(t)) continue;
      if ([...(needs.get(t) ?? [])].every((p) => done.has(p))) {
        out.push(t);
        done.add(t);
        progress = true;
      }
    }
  }
  return [...out, ...tables.filter((t) => !done.has(t))];
}
