import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { DomainError } from '@ew/shared/utils';
import { createTestDatabase, PLATFORM_MIGRATIONS, tenantSchema, type TestDatabase } from '../../src';

let t: TestDatabase;
const A = randomUUID();
const B = randomUUID();

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.migrate(PLATFORM_MIGRATIONS);
  for (const [id, name] of [
    [A, 'Source'],
    [B, 'Copy'],
  ] as const) {
    await t.db.provisionTenant(id, name);
    const s = `"${tenantSchema(id)}"`;
    await t.db.owner.query(`CREATE TABLE ${s}.things (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, title text, extra text)`);
    await t.db.owner.query(`ALTER TABLE ${s}.things ENABLE ROW LEVEL SECURITY`);
    await t.db.owner.query(
      `CREATE POLICY tenant_isolation ON ${s}.things USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`,
    );
    await t.db.owner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${s}.things TO ew_app`);
  }
  await t.db.owner.query(`ALTER TABLE "${tenantSchema(B)}".things DROP COLUMN extra`);
  // Lines refer to their heads and sort before them: copying must follow the references.
  for (const id of [A, B]) {
    const s = `"${tenantSchema(id)}"`;
    await t.db.owner.query(`CREATE TABLE ${s}.zz_heads (id uuid PRIMARY KEY, tenant_id uuid NOT NULL)`);
    await t.db.owner.query(
      `CREATE TABLE ${s}.aa_lines (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, head uuid NOT NULL REFERENCES ${s}.zz_heads(id))`,
    );
    await t.db.owner.query(`GRANT SELECT, INSERT ON ${s}.zz_heads, ${s}.aa_lines TO ew_app`);
  }
  await t.db.withTenant(A, async (c) => {
    await c.query(`INSERT INTO "${tenantSchema(A)}".things VALUES ($1, $3, 'one', 'x'), ($2, $3, 'two', 'y')`, [
      randomUUID(),
      randomUUID(),
      A,
    ]);
    await c.query("INSERT INTO ew.sequences (tenant_id, field, prefix, last) VALUES ($1, 'inv', 'INV-', 41)", [A]);
    const head = randomUUID();
    await c.query(`INSERT INTO "${tenantSchema(A)}".zz_heads VALUES ($1, $2)`, [head, A]);
    await c.query(`INSERT INTO "${tenantSchema(A)}".aa_lines VALUES ($1, $2, $3)`, [randomUUID(), A, head]);
  });
});
afterAll(async () => {
  await t.drop();
});

describe('copying and dropping a workspace', () => {
  it('copies the records the target can hold, and re-keys platform rows', async () => {
    const n = await t.db.copyTenantRows(A, B, { records: true, ewTables: ['sequences'], maxRecords: 10 });
    expect(n).toEqual({ things: 2, zz_heads: 1, aa_lines: 1, 'ew.sequences': 1 });
    const rows = await t.db.withTenant(
      B,
      async (c) =>
        (await c.query<{ tenant_id: string; title: string }>(`SELECT tenant_id, title FROM "${tenantSchema(B)}".things ORDER BY title`))
          .rows,
    );
    expect(rows).toEqual([
      { tenant_id: B, title: 'one' },
      { tenant_id: B, title: 'two' },
    ]);
    const seq = await t.db.withTenant(
      B,
      async (c) => (await c.query<{ tenant_id: string; last: string }>('SELECT tenant_id, last FROM ew.sequences')).rows,
    );
    expect(seq).toEqual([{ tenant_id: B, last: '41' }]);
  });

  it('refuses to copy more records than allowed, and copies nothing then', async () => {
    const C = randomUUID();
    await t.db.provisionTenant(C, 'Small');
    await t.db.owner.query(`CREATE TABLE "${tenantSchema(C)}".things (id uuid PRIMARY KEY, tenant_id uuid, title text)`);
    await t.db.owner.query(`GRANT SELECT, INSERT ON "${tenantSchema(C)}".things TO ew_app`);
    const e = await t.db.copyTenantRows(A, C, { records: true, ewTables: ['sequences'], maxRecords: 1 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DomainError);
    expect(
      await t.db.withTenant(C, async (c) => (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM ew.sequences')).rows[0]),
    ).toEqual({ n: 0 });
  });

  it('drops a workspace: rows, schema and tenant, and nothing of the others', async () => {
    await t.db.dropTenant(B);
    const schemas = await t.db.owner.query('SELECT nspname FROM pg_namespace WHERE nspname = $1', [tenantSchema(B)]);
    expect(schemas.rowCount).toBe(0);
    expect((await t.db.owner.query('SELECT 1 FROM ew.tenants WHERE id = $1', [B])).rowCount).toBe(0);
    const left = await t.db.withTenant(
      B,
      async (c) => (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM ew.sequences')).rows[0],
    );
    expect(left).toEqual({ n: 0 });
    const kept = await t.db.withTenant(
      A,
      async (c) => (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM ew.sequences')).rows[0],
    );
    expect(kept).toEqual({ n: 1 });
  });
});
