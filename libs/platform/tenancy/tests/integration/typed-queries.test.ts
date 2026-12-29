import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '../../src';

let t: TestDatabase;
const a = randomUUID();
const b = randomUUID();

const entry = (tenantId: string, object: string) => ({
  id: randomUUID(),
  tenant_id: tenantId,
  at: new Date(),
  actor: { type: 'user', id: 'u1' },
  object,
  record_id: randomUUID(),
  action: 'create',
  after: {},
});

beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate(PLATFORM_MIGRATIONS);
  await t.db.provisionTenant(a, 'Workspace A');
  await t.db.provisionTenant(b, 'Workspace B');
  await t.db.systemDb
    .insertInto('ew.audit_log')
    .values([entry(a, 'crm.deal'), entry(b, 'crm.lead')])
    .execute();
});
afterAll(async () => {
  await t.drop();
});

describe('typed queries (ADR 0035)', () => {
  it('see only their own workspace inside tx, on every statement', async () => {
    const seen = await t.db.tx(a, async (q) => {
      const first = await q.selectFrom('ew.audit_log').select('object').execute();
      const second = await q
        .selectFrom('ew.audit_log')
        .select(({ fn }) => fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      return { first: first.map((r) => r.object), count: Number(second.n) };
    });
    expect(seen).toEqual({ first: ['crm.deal'], count: 1 });
    expect(await t.db.tx(b, (q) => q.selectFrom('ew.audit_log').select('object').execute())).toEqual([{ object: 'crm.lead' }]);
  });

  it('see nothing as the runtime role outside a workspace, and everything as the owner', async () => {
    expect(await t.db.appDb.selectFrom('ew.audit_log').select('object').execute()).toEqual([]);
    expect((await t.db.systemDb.selectFrom('ew.audit_log').select('object').orderBy('object').execute()).map((r) => r.object)).toEqual([
      'crm.deal',
      'crm.lead',
    ]);
  });

  it('roll back every statement when the work throws, and share the transaction with raw queries', async () => {
    await expect(
      t.db.tx(a, async (q, client) => {
        await q.insertInto('ew.audit_log').values(entry(a, 'crm.rolled')).execute();
        const raw = await client.query<{ n: string }>("SELECT count(*) AS n FROM ew.audit_log WHERE object = 'crm.rolled'");
        expect(raw.rows[0]?.n).toBe('1');
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect(await t.db.systemDb.selectFrom('ew.audit_log').select('id').where('object', '=', 'crm.rolled').execute()).toEqual([]);
  });

  it('refuse to write another workspace’s rows from inside a workspace', async () => {
    await expect(t.db.tx(a, (q) => q.insertInto('ew.audit_log').values(entry(b, 'crm.sneaky')).execute())).rejects.toThrow(
      /row-level security/,
    );
  });

  it('commit owner transactions as one unit', async () => {
    await expect(
      t.db.systemTx(async (q) => {
        await q.insertInto('ew.audit_log').values(entry(b, 'crm.half')).execute();
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect(await t.db.systemDb.selectFrom('ew.audit_log').select('id').where('object', '=', 'crm.half').execute()).toEqual([]);
  });
});
