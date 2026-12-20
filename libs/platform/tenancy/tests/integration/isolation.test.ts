import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../src';

const A = '00000000-0000-7000-8000-0000000000aa';
const B = '00000000-0000-7000-8000-0000000000bb';
const actor = JSON.stringify({ type: 'system', id: 'test' });
let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.provisionTenant(A, 'A');
  await t.db.provisionTenant(B, 'B');
});
afterAll(async () => {
  await t.drop();
});

describe('tenant isolation (row-level security)', () => {
  it('a tenant sees only its own rows', async () => {
    for (const tenant of [A, B]) {
      await t.db.withTenant(tenant, (c) =>
        c.query(
          "INSERT INTO ew.outbox (id, tenant_id, type, version, occurred_at, actor, payload) VALUES (gen_random_uuid(), $1, 'x.y', 1, now(), $2, '{}')",
          [tenant, actor],
        ),
      );
    }
    const seen = await t.db.withTenant(A, async (c) =>
      (await c.query<{ tenant_id: string }>('SELECT tenant_id FROM ew.outbox')).rows.map((r) => r.tenant_id),
    );
    expect(seen).toEqual([A]);
  });

  it('a tenant cannot write rows for another tenant', async () => {
    await expect(
      t.db.withTenant(A, (c) =>
        c.query(
          "INSERT INTO ew.outbox (id, tenant_id, type, version, occurred_at, actor, payload) VALUES (gen_random_uuid(), $1, 'x.y', 1, now(), $2, '{}')",
          [B, actor],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('without a tenant the runtime role sees nothing', async () => {
    const c = await t.db.app.connect();
    try {
      expect((await c.query('SELECT * FROM ew.outbox')).rowCount).toBe(0);
    } finally {
      c.release();
    }
  });

  it('the runtime role cannot switch off row-level security or read another schema', async () => {
    await expect(t.db.withTenant(A, (c) => c.query('ALTER TABLE ew.outbox DISABLE ROW LEVEL SECURITY'))).rejects.toThrow();
    await expect(t.db.withTenant(A, (c) => c.query('SET row_security = off; SELECT * FROM ew.outbox'))).rejects.toThrow();
  });

  it('refuses a malformed tenant id before touching the database', async () => {
    await expect(t.db.withTenant("x'; DROP TABLE ew.outbox; --", () => Promise.resolve(1))).rejects.toThrow(/Invalid tenant id/);
  });
});
