import type { Pool, PoolClient } from 'pg';
import { tenantSchema } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import { orderOf, planDdl, type ActualTable, type DdlPlan } from '../domain/ddl';
import type { TableSpec } from '../domain/storage';

export async function readCatalog(c: PoolClient, schema: string): Promise<ActualTable[]> {
  const cols = await c.query<{ table_name: string; column_name: string; data_type: string; udt_name: string }>(
    'SELECT table_name, column_name, data_type, udt_name FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position',
    [schema],
  );
  const uniques = await c.query<{ tablename: string; indexname: string }>(
    "SELECT tablename, indexname FROM pg_indexes WHERE schemaname = $1 AND indexname LIKE 'uq\\_%'",
    [schema],
  );
  const tables = new Map<
    string,
    ActualTable & { columns: { column: string; sqlType: string }[]; uniqueColumns: string[]; indexedColumns: string[]; orders: string[] }
  >();
  for (const r of cols.rows) {
    const t = tables.get(r.table_name) ?? { table: r.table_name, columns: [], uniqueColumns: [], indexedColumns: [], orders: [] };
    const sqlType =
      r.data_type === 'ARRAY'
        ? `${r.udt_name.replace(/^_/, '')}[]`
        : r.data_type === 'timestamp with time zone'
          ? 'timestamptz'
          : r.data_type;
    t.columns.push({ column: r.column_name, sqlType });
    tables.set(r.table_name, t);
  }
  for (const u of uniques.rows) {
    const t = tables.get(u.tablename);
    if (t) t.uniqueColumns.push(u.indexname.slice(`uq_${u.tablename}_`.length));
  }
  const indexed = await c.query<{ table_name: string; column_name: string }>(
    `SELECT t.relname AS table_name, a.attname AS column_name
       FROM pg_index i
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0]
      WHERE n.nspname = $1 AND i.indnatts = 1 AND NOT i.indisunique`,
    [schema],
  );
  for (const r of indexed.rows) tables.get(r.table_name)?.indexedColumns.push(r.column_name);
  // Bit 1 of an index option is DESC, bit 2 NULLS FIRST; only orders the lists ask for are of use to them.
  const orders = await c.query<{ table_name: string; columns: string[]; options: number[] }>(
    `SELECT t.relname AS table_name,
            array_agg(a.attname::text ORDER BY k.n) AS columns,
            array_agg(i.indoption[k.n - 1]::int ORDER BY k.n) AS options
       FROM pg_index i
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       CROSS JOIN LATERAL unnest(i.indkey::int[]) WITH ORDINALITY AS k (attnum, n)
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
      WHERE n.nspname = $1 AND i.indnatts BETWEEN 2 AND 3 AND NOT i.indisunique
      GROUP BY i.indexrelid, t.relname`,
    [schema],
  );
  for (const r of orders.rows) {
    const [first, ...rest] = r.columns;
    if (r.columns.length === 2) tables.get(r.table_name)?.orders.push(r.columns.join(','));
    else if (first !== undefined && rest.join(',') === 'created_at,id' && (r.options[0] === 0 || r.options[0] === 1))
      tables.get(r.table_name)?.orders.push(orderOf(first, r.options[0] === 1));
  }
  return [...tables.values()];
}

/**
 * Bring a tenant's record tables in line with its metadata. Runs as the owner role in one
 * transaction. Blocked changes and unapproved destructive steps stop it before anything runs.
 */
export async function syncSchema(
  owner: Pool,
  tenantId: string,
  desired: readonly TableSpec[],
  options: { approveDestructive?: boolean } = {},
): Promise<DdlPlan> {
  const schema = tenantSchema(tenantId);
  const c = await owner.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [schema]);
    const plan = planDdl(schema, desired, await readCatalog(c, schema));
    if (plan.blocked.length > 0)
      throw new DomainError('VALIDATION_FAILED', `These storage changes need a data migration: ${plan.blocked.join('; ')}`, {
        blocked: plan.blocked,
      });
    const destructive = plan.steps.filter((s) => s.destructive);
    if (destructive.length > 0 && options.approveDestructive !== true) {
      throw new DomainError(
        'DESTRUCTIVE_CHANGE_NEEDS_APPROVAL',
        `Applying the metadata would ${destructive.map((s) => s.description).join(', ')}`,
        { steps: destructive.map((s) => s.description) },
      );
    }
    for (const step of plan.steps) await c.query(step.sql);
    await c.query('COMMIT');
    return plan;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** The record tables of a workspace, made to follow its metadata. The owner of the tables does it. */
export interface RecordTables {
  /** What cannot be done to them without moving data first. Changes nothing. */
  blocked(tenantId: string, desired: readonly TableSpec[]): Promise<readonly string[]>;
  sync(tenantId: string, desired: readonly TableSpec[], options: { readonly approveDestructive: boolean }): Promise<void>;
}

export function recordTables(owner: Pool): RecordTables {
  return {
    async blocked(tenantId, desired) {
      const schema = tenantSchema(tenantId);
      const c = await owner.connect();
      try {
        return planDdl(schema, desired, await readCatalog(c, schema)).blocked;
      } finally {
        c.release();
      }
    },
    async sync(tenantId, desired, options) {
      await syncSchema(owner, tenantId, desired, options);
    },
  };
}
