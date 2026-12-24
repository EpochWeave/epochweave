import { Pool, type PoolClient } from 'pg';
import { ident, tenantSchema } from '../domain/identifiers';
import { PLATFORM_MIGRATIONS, type Migration } from './platform-migrations';

/**
 * Two connection pools with different powers:
 * - owner: runs migrations and metadata-driven DDL; never used for tenant data access;
 * - app: the runtime role (no BYPASSRLS); every query runs inside `withTenant`, so row-level
 *   security applies to it.
 */
export class TenantDatabase {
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
  }

  static fromUrls(ownerUrl: string, appUrl: string): TenantDatabase {
    return new TenantDatabase(new Pool({ connectionString: ownerUrl, max: 4 }), new Pool({ connectionString: appUrl, max: 20 }));
  }

  async close(): Promise<void> {
    await Promise.all([this.owner.end(), this.app.end()]);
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
   * Run `fn` in one transaction as the runtime role with the tenant set, so row-level security
   * limits every statement to this tenant. Commits when `fn` resolves, rolls back when it throws.
   */
  async withTenant<T>(tenantId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    tenantSchema(tenantId); // validates the id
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
