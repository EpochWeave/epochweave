import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '../../src';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.migrate(PLATFORM_MIGRATIONS);
});
afterAll(async () => {
  await t.drop();
});

describe('the record history', () => {
  it('cannot be changed or removed, even by the owner role, except when its workspace is deleted', async () => {
    const tenantId = randomUUID();
    await t.db.provisionTenant(tenantId, 'History');
    await t.db.owner.query(
      `INSERT INTO ew.audit_log (id, tenant_id, at, actor, object, record_id, action, after)
       VALUES ($1, $2, now(), '{"type":"user","id":"u1"}', 'crm.deal', $3, 'create', '{}')`,
      [randomUUID(), tenantId, randomUUID()],
    );
    await expect(t.db.owner.query('UPDATE ew.audit_log SET action = $1 WHERE tenant_id = $2', ['delete', tenantId])).rejects.toThrow(
      /append-only/,
    );
    await expect(t.db.owner.query('DELETE FROM ew.audit_log WHERE tenant_id = $1', [tenantId])).rejects.toThrow(/append-only/);
    await expect(t.db.owner.query('TRUNCATE ew.audit_log')).rejects.toThrow(/append-only/);

    await t.db.dropTenant(tenantId);
    expect((await t.db.owner.query('SELECT 1 FROM ew.audit_log WHERE tenant_id = $1', [tenantId])).rowCount).toBe(0);
  });
});
