/**
 * The restore drill (ADR 0033): back up a database with tools/ops/backup.sh, restore it into an
 * empty one with tools/ops/restore.sh, and check that nothing was lost and every protection holds.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StaffLog } from '@ew/platform/staff';
import { createTestDatabase, kyselyForPool, type TestDatabase } from '@ew/platform/tenancy';
import { ALL_MIGRATIONS } from '../../src';

const tools = fileURLToPath(new URL('../../../../../tools/ops/', import.meta.url));
const adminUrl = process.env['EW_TEST_ADMIN_URL'] ?? 'postgres://ew_owner:ew_owner_dev@localhost:55432/postgres';
let source: TestDatabase;
let target: Pool;
let dir: string;
const targetName = `ew_drill_${randomBytes(6).toString('hex')}`;
const urlOf = (name: string) => Object.assign(new URL(adminUrl), { pathname: `/${name}` }).toString();

async function admin(sql: string): Promise<void> {
  const c = new Client({ connectionString: adminUrl });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

const counts = async (q: (sql: string) => Promise<{ rows: { table_name: string; n: string }[] }>) => {
  const tables = (
    await q(`SELECT table_name, 0 AS n FROM information_schema.tables WHERE table_schema = 'ew' AND table_type = 'BASE TABLE' ORDER BY 1`)
  ).rows;
  const out: Record<string, number> = {};
  for (const t of tables)
    out[t.table_name] = Number((await q(`SELECT '${t.table_name}' AS table_name, count(*) AS n FROM ew.${t.table_name}`)).rows[0]?.n);
  return out;
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ew-drill-'));
  source = await createTestDatabase();
  await source.db.migrate(ALL_MIGRATIONS);
  const tenantId = randomUUID();
  await source.db.provisionTenant(tenantId, 'Drill Workspace');
  await source.db.owner.query(
    `INSERT INTO ew.audit_log (id, tenant_id, at, actor, object, record_id, action, after)
     VALUES ($1, $2, now(), '{"type":"user","id":"u1"}', 'crm.deal', $3, 'create', '{"name":"Mill"}')`,
    [randomUUID(), tenantId, randomUUID()],
  );
  await source.db.owner.query('INSERT INTO ew.authz_changes (tenant_id, applied_at, attempts) VALUES ($1, now(), 1)', [tenantId]);
  const log = new StaffLog(source.db.ownerDb);
  await source.db.ownerTx(async (q) => {
    for (const action of ['client.note', 'client.suspend', 'client.restore'])
      await log.append(q, { staffId: null, action, targetType: 'workspace', targetId: tenantId, tenantId, reason: 'Drill' }, new Date());
  });
  await admin(`CREATE DATABASE ${targetName}`);
  await admin(`GRANT CONNECT ON DATABASE ${targetName} TO ew_app`);
  target = new Pool({ connectionString: urlOf(targetName), max: 2 });
});

afterAll(async () => {
  await target.end();
  await source.drop();
  await admin(`DROP DATABASE IF EXISTS ${targetName} WITH (FORCE)`);
  rmSync(dir, { recursive: true, force: true });
});

describe('backup and restore', () => {
  it('restores every row, migration, policy and trigger, and refuses a tampered file', async () => {
    const file = join(dir, 'ew.dump');
    execFileSync(join(tools, 'backup.sh'), [urlOf(source.name), file], { stdio: 'pipe' });
    execFileSync(join(tools, 'restore.sh'), [file, urlOf(targetName)], { stdio: 'pipe' });

    expect(await counts((s) => target.query(s))).toEqual(await counts((s) => source.db.owner.query(s)));
    const migrations = async (p: Pool) => (await p.query<{ id: string }>('SELECT id FROM public.ew_schema_migrations ORDER BY id')).rows;
    expect(await migrations(target)).toEqual(await migrations(source.db.owner));
    expect((await target.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_namespace WHERE nspname LIKE 't\\_%'")).rows[0]?.n).toBe(
      1,
    );

    expect(await new StaffLog(kyselyForPool(target)).verify()).toEqual({ ok: true, entries: 3 });
    await expect(target.query("UPDATE ew.audit_log SET action = 'delete'")).rejects.toThrow(/append-only/);
    await expect(target.query("UPDATE ew.staff_log SET reason = 'edited'")).rejects.toThrow();
    const unprotected = await target.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'ew' AND c.relkind = 'r' AND c.relname IN ('audit_log', 'outbox', 'workspace_metadata') AND NOT c.relrowsecurity`,
    );
    expect(unprotected.rows).toEqual([]);

    // OpenFGA is not in the backup: every permission change waits to be applied to an empty store.
    expect((await target.query<{ n: number }>('SELECT count(*)::int AS n FROM ew.authz_changes WHERE applied_at IS NULL')).rows[0]?.n).toBe(
      1,
    );

    // The runtime login still works on the restored copy, inside row-level security.
    const appUrl = Object.assign(new URL(urlOf(targetName)), { username: 'ew_app', password: 'ew_app_dev' }).toString();
    const app = new Client({ connectionString: appUrl });
    await app.connect();
    try {
      expect((await app.query<{ n: number }>('SELECT count(*)::int AS n FROM ew.audit_log')).rows[0]?.n).toBe(0);
    } finally {
      await app.end();
    }

    writeFileSync(`${file}.sha256`, '0'.repeat(64));
    expect(() => execFileSync(join(tools, 'restore.sh'), [file, urlOf(targetName)], { stdio: 'pipe' })).toThrow(/checksum/);
  });
});
