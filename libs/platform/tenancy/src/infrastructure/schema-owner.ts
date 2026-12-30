import { Pool } from 'pg';
import { DomainError } from '@ew/shared/utils';
import { ident, tenantSchema } from '../domain/identifiers';
import { PLATFORM_MIGRATIONS, type Migration } from './platform-migrations';

/** Whether row-level security, which workspace tables force on their owner too, leaves this login everything. */
export async function seesEveryWorkspace(pool: Pool): Promise<{ readonly login: string; readonly sees: boolean }> {
  const { rows } = await pool.query<{ login: string; sees: boolean }>(
    'SELECT quote_ident(rolname) AS login, rolsuper OR rolbypassrls AS sees FROM pg_roles WHERE rolname = current_user',
  );
  return rows[0] ?? { login: 'in the database URL', sees: false };
}

export const heldBack = (which: string, login: string): string =>
  `The ${which} database login ${login} is held back by row-level security, so work that spans workspaces, such as events, ` +
  `invitations and schedules, would stop without an error. As the database superuser, run: ALTER ROLE ${login} BYPASSRLS`;

/** Making and removing workspaces: work for the owner of the tables. */
export interface WorkspaceSchemas {
  provision(tenantId: string, name: string): Promise<void>;
  drop(tenantId: string): Promise<void>;
}

/**
 * The login that owns every table. Only the schema service has it in production (ADR 0052), and it
 * does nothing but this: migrations, making and removing workspaces, and their record tables.
 */
export class SchemaOwner implements WorkspaceSchemas {
  constructor(
    readonly pool: Pool,
    onIdleError: (e: Error) => void = (e) => {
      process.emitWarning(`An idle database connection was closed: ${e.message}`, 'DatabaseWarning');
    },
  ) {
    pool.on('error', onIdleError);
  }

  /** No statement limit: migrations wait on an advisory lock and can rewrite large tables. */
  static fromUrl(url: string): SchemaOwner {
    return new SchemaOwner(
      new Pool({ connectionString: url, max: 4, connectionTimeoutMillis: 10_000, idle_in_transaction_session_timeout: 5 * 60_000 }),
    );
  }

  close(): Promise<void> {
    return this.pool.end();
  }

  /** Apply platform migrations not yet applied, in order, each in its own transaction. */
  async migrate(migrations: readonly Migration[] = PLATFORM_MIGRATIONS): Promise<string[]> {
    const { login, sees } = await seesEveryWorkspace(this.pool);
    if (!sees) throw new Error(heldBack('owner', login));
    const c = await this.pool.connect();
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
  async provision(tenantId: string, name: string): Promise<void> {
    const schema = ident(tenantSchema(tenantId));
    const c = await this.pool.connect();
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
   * Remove a workspace: every `ew.*` row it owns, its schema and its tenant row. Used for sandboxes
   * (ADR 0029) and deleted workspaces (ADR 0034). Like provisioning, this is schema work, so it runs
   * as the owner; rows are deleted in passes so foreign keys between tables do not matter.
   *
   * Append-only evidence about the workspace (the staff action log) is kept. Its rows still point at
   * the tenant row, which then stays as a tombstone: its name and `purged_at`, nothing else.
   */
  async drop(tenantId: string): Promise<void> {
    const schema = tenantSchema(tenantId);
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const { rows } = await c.query<{ ending: boolean }>(
        `SELECT deletion_due_at IS NOT NULL OR EXISTS (SELECT 1 FROM ew.sandboxes s WHERE s.tenant_id = t.id)
             OR NOT EXISTS (SELECT 1 FROM ew.workspace_metadata m WHERE m.tenant_id = t.id AND m.version > 0) AS ending
           FROM ew.tenants t WHERE t.id = $1 AND t.purged_at IS NULL`,
        [tenantId],
      );
      if (rows[0]?.ending === false)
        throw new DomainError('CONFLICT', 'Only a sandbox, an unused workspace or one whose owners asked for its deletion can be removed');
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
}
