import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Actor, FieldProps, ObjectProps } from '@ew/shared/contracts';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import { desiredTables, RecordRepository, syncSchema, type ObjectModel } from '../../src';

const A = '00000000-0000-7000-8000-0000000000a1';
const B = '00000000-0000-7000-8000-0000000000b1';
const actor: Actor = { type: 'user', id: '00000000-0000-7000-8000-0000000000c1' };

const customer: ObjectProps = { key: 'crm.customer', labelSingular: 'Customer', labelPlural: 'Customers' };
const fields: FieldProps[] = [
  { object: 'crm.customer', key: 'name', type: 'text', label: 'Name', required: true, unique: true },
  { object: 'crm.customer', key: 'email', type: 'email', label: 'Email' },
  { object: 'crm.customer', key: 'credit', type: 'money', label: 'Credit' },
  {
    object: 'crm.customer',
    key: 'tier',
    type: 'select',
    label: 'Tier',
    options: [
      { id: 'gold', label: 'Gold' },
      { id: 'silver', label: 'Silver' },
    ],
  },
  { object: 'crm.customer', key: 'joined', type: 'date', label: 'Joined' },
  { object: 'crm.customer', key: 'parent', type: 'relation', label: 'Parent', target: 'crm.customer' },
  {
    object: 'crm.customer',
    key: 'tags',
    type: 'multiSelect',
    label: 'Tags',
    options: [
      { id: 'vip', label: 'VIP' },
      { id: 'new', label: 'New' },
    ],
  },
];
const [table] = desiredTables([customer], fields);
if (!table) throw new Error('no table');
const model: ObjectModel = { object: customer, fields, table };

let t: TestDatabase;
let repo: RecordRepository;
const ctxA = { tenantId: A, actor };
const ctxB = { tenantId: B, actor };

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'OK';
}

beforeAll(async () => {
  t = await createTestDatabase();
  for (const id of [A, B]) {
    await t.db.provisionTenant(id, id);
    await syncSchema(t.owner, id, [table]);
  }
  repo = new RecordRepository(t.db);
});
afterAll(async () => {
  await t.drop();
});

describe('records', () => {
  it('creates, reads and updates with exact values and versions', async () => {
    const rec = await repo.create(ctxA, model, {
      name: 'Acme',
      email: 'ops@acme.test',
      credit: { amount: '1500.50', currency: 'KES' },
      tier: 'gold',
      joined: '2024-02-29',
      tags: ['vip'],
    });
    expect(rec.version).toBe(1);
    expect(rec.values).toMatchObject({ credit: { amount: '1500.5', currency: 'KES' }, joined: '2024-02-29', tags: ['vip'], parent: null });
    const updated = await repo.update(ctxA, model, rec.id, 1, { tier: 'silver' });
    expect(updated.version).toBe(2);
    expect((await repo.get(ctxA, model, rec.id))?.values['tier']).toBe('silver');
  });

  it('refuses a stale version', async () => {
    const rec = await repo.create(ctxA, model, { name: 'Stale Co' });
    await repo.update(ctxA, model, rec.id, 1, { email: 'a@b.test' });
    expect(await code(repo.update(ctxA, model, rec.id, 1, { email: 'c@d.test' }))).toBe('VERSION_CONFLICT');
  });

  it('validates every field together', async () => {
    try {
      await repo.create(ctxA, model, { email: 'nope', tier: 'bronze', credit: { amount: 12.5, currency: 'KES' }, extra: 1 });
      expect.fail('expected validation to fail');
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      expect(Object.keys((e as DomainError).details['fields'] as object).sort()).toEqual(['credit', 'email', 'extra', 'name', 'tier']);
    }
  });

  it('enforces unique fields and existing relations', async () => {
    await repo.create(ctxA, model, { name: 'Unique Ltd' });
    expect(await code(repo.create(ctxA, model, { name: 'Unique Ltd' }))).toBe('CONFLICT');
    expect(await code(repo.create(ctxA, model, { name: 'Orphan', parent: '00000000-0000-7000-8000-000000000999' }))).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('keeps tenants apart, even with the same object and a known id', async () => {
    const rec = await repo.create(ctxA, model, { name: 'Secret A' });
    expect(await repo.get(ctxB, model, rec.id)).toBeUndefined();
    expect((await repo.list(ctxB, model)).records.map((r) => r.values['name'])).not.toContain('Secret A');
    // Even a hand-written query into tenant A's table, made in tenant B's context, sees no rows.
    const rows = await t.db.withTenant(B, async (c) => (await c.query(`SELECT * FROM t_${A.replace(/-/g, '')}.crm__customer`)).rowCount);
    expect(rows).toBe(0);
  });

  it('records the audit trail and an outbox event in the same transaction', async () => {
    const rec = await repo.create(ctxA, model, { name: 'Audited' });
    const upd = await repo.update(ctxA, model, rec.id, 1, { tier: 'gold' });
    await repo.delete(ctxA, model, rec.id, upd.version);
    const history = await repo.history(ctxA, model, rec.id);
    expect(history.map((h) => h.action)).toEqual(['create', 'update', 'delete']);
    expect(history[1]?.before).toMatchObject({ tier: null });
    expect(history[1]?.after).toMatchObject({ tier: 'gold' });
    const events = await t.db.withTenant(A, async (c) =>
      (await c.query<{ type: string }>("SELECT type FROM ew.outbox WHERE payload->>'id' = $1 ORDER BY occurred_at, id", [rec.id])).rows.map(
        (r) => r.type,
      ),
    );
    expect(events).toEqual(['record.created', 'record.updated', 'record.deleted']);
    expect(await repo.get(ctxA, model, rec.id)).toBeUndefined();
  });

  it('filters, sorts and pages', async () => {
    for (const [name, amount] of [
      ['P1', '10'],
      ['P2', '30'],
      ['P3', '20'],
    ] as const) {
      await repo.create(ctxA, model, { name, credit: { amount, currency: 'KES' }, tags: ['new'] });
    }
    const page1 = await repo.list(ctxA, model, {
      filter: [{ field: 'tags', op: 'contains', value: 'new' }],
      sort: [{ field: 'credit', direction: 'desc' }],
      limit: 2,
    });
    expect(page1.records.map((r) => r.values['name'])).toEqual(['P2', 'P3']);
    const page2 = await repo.list(ctxA, model, {
      filter: [{ field: 'tags', op: 'contains', value: 'new' }],
      sort: [{ field: 'credit', direction: 'desc' }],
      limit: 2,
      ...(page1.next ? { after: page1.next } : {}),
    });
    expect(page2.records.map((r) => r.values['name'])).toEqual(['P1']);
    expect(page2.next).toBeUndefined();
    const big = await repo.list(ctxA, model, {
      filter: [
        { field: 'credit', op: 'gte', value: { amount: '20', currency: 'KES' } },
        { field: 'name', op: 'in', value: ['P1', 'P2', 'P3'] },
      ],
    });
    expect(big.records.map((r) => r.values['name']).sort()).toEqual(['P2', 'P3']);
  });

  it('restricts a list to owned records and given ids', async () => {
    const other: Actor = { type: 'user', id: '00000000-0000-7000-8000-0000000000c2' };
    const viaAgent: Actor = { type: 'agent', id: 'helper', onBehalfOf: other.id };
    const mine = await repo.create({ tenantId: A, actor: other }, model, { name: 'R-own' });
    const byAgent = await repo.create({ tenantId: A, actor: viaAgent }, model, { name: 'R-agent' });
    const shared = await repo.create(ctxA, model, { name: 'R-shared' });
    await repo.create(ctxA, model, { name: 'R-hidden' });
    const names = async (restrict: { ownedBy?: string; ids: string[] }): Promise<unknown[]> =>
      (await repo.list(ctxA, model, { filter: [{ field: 'name', op: 'contains', value: 'R-' }], restrict })).records
        .map((r) => r.values['name'])
        .sort();
    expect(await names({ ownedBy: other.id, ids: [shared.id] })).toEqual(['R-agent', 'R-own', 'R-shared']);
    expect(await names({ ids: [mine.id, byAgent.id] })).toEqual(['R-agent', 'R-own']);
    expect(await names({ ids: [] })).toEqual([]);
  });
});

describe('search, exclusions and counts', () => {
  it('finds by words in text fields, excludes values, keeps empty values in "is not", and counts by group', async () => {
    const ctx = { tenantId: B, actor };
    await repo.create(ctx, model, { name: 'Wanjiku Farms', email: 'orders@wanjiku.example', tier: 'gold', tags: ['vip'] });
    await repo.create(ctx, model, { name: 'Baraka Mills', email: 'info@baraka.example', tier: 'silver', tags: ['new'] });
    await repo.create(ctx, model, { name: 'Kito Traders', tier: 'gold' });
    await repo.create(ctx, model, { name: 'Amani Stores' });
    const names = async (q: Parameters<typeof repo.list>[2]): Promise<unknown[]> =>
      (await repo.list(ctx, model, q)).records.map((r) => r.values['name']).sort();

    expect(await names({ search: 'wanjiku' })).toEqual(['Wanjiku Farms']);
    expect(await names({ search: 'example mills' })).toEqual(['Baraka Mills']);
    expect(await names({ search: '100%' })).toEqual([]);
    expect(await names({ filter: [{ field: 'name', op: 'notContains', value: 'farms' }] })).toEqual([
      'Amani Stores',
      'Baraka Mills',
      'Kito Traders',
    ]);
    expect(await names({ filter: [{ field: 'tier', op: 'notIn', value: ['gold'] }] })).toEqual(['Amani Stores', 'Baraka Mills']);
    expect(await names({ filter: [{ field: 'tier', op: 'neq', value: 'silver' }] })).toEqual([
      'Amani Stores',
      'Kito Traders',
      'Wanjiku Farms',
    ]);
    expect(await names({ filter: [{ field: 'tags', op: 'notContains', value: 'vip' }] })).toEqual([
      'Amani Stores',
      'Baraka Mills',
      'Kito Traders',
    ]);

    expect(await repo.count(ctx, model, { groupBy: 'tier' })).toEqual({
      total: 4,
      groups: [
        { value: 'gold', count: 2 },
        { value: 'silver', count: 1 },
        { value: null, count: 1 },
      ],
    });
    expect(await repo.count(ctx, model, { search: 'example' })).toEqual({ total: 2 });
    expect(await repo.count(ctx, model, { restrict: { ids: [] } })).toEqual({ total: 0 });
    await expect(repo.count(ctx, model, { groupBy: 'tags' })).rejects.toThrow('cannot be grouped');
  });

  it('counts several views in one statement, and names linked records in one statement, within what the caller may read', async () => {
    const ctx = { tenantId: B, actor };
    // Statements that read the customers table are counted: one round trip however many views there are.
    const spy = vi.spyOn(pg.Client.prototype, 'query');
    const statements = (): number =>
      spy.mock.calls.filter((call) => {
        const sql: unknown = call[0];
        return typeof sql === 'string' && sql.includes('crm__customer');
      }).length;
    const counted = repo;

    const views = [
      {},
      { filter: [{ field: 'tier', op: 'eq' as const, value: 'gold' }] },
      { filter: [{ field: 'tier', op: 'isNull' as const, value: true }] },
      { search: 'example' },
      { filter: [{ field: 'tags', op: 'contains' as const, value: 'vip' }], search: 'wanjiku' },
    ];
    spy.mockClear();
    expect(await counted.countEach(ctx, model, views)).toEqual([4, 2, 1, 2, 1]);
    expect(statements()).toBe(1);
    expect(await counted.countEach(ctx, model, [])).toEqual([]);

    // A reader limited to some records counts only those.
    const all = (await repo.list(ctx, model, {})).records;
    const gold = all.filter((r) => r.values['tier'] === 'gold').map((r) => r.id);
    expect(await repo.countEach(ctx, model, views.slice(0, 2), { ids: gold.slice(0, 1) })).toEqual([1, 1]);
    expect(await repo.countEach(ctx, model, views.slice(0, 1), { ids: [] })).toEqual([0]);

    spy.mockClear();
    const byName = await counted.titles(
      ctx,
      model,
      all.map((r) => r.id),
    );
    expect(Object.values(byName).sort()).toEqual(['Amani Stores', 'Baraka Mills', 'Kito Traders', 'Wanjiku Farms']);
    expect(statements()).toBe(1);
    spy.mockRestore();
    // Only readable records are named; deleted and other workspaces' records are not.
    const firstGold = gold[0] ?? '';
    expect(
      Object.keys(
        await repo.titles(
          ctx,
          model,
          all.map((r) => r.id),
          { ids: [firstGold] },
        ),
      ),
    ).toEqual([firstGold]);
    const amani = all.find((r) => r.values['name'] === 'Amani Stores');
    if (!amani) throw new Error('no Amani Stores');
    await repo.delete(ctx, model, amani.id, amani.version);
    expect(Object.keys(await repo.titles(ctx, model, [amani.id]))).toEqual([]);
    expect(await repo.titles({ tenantId: A, actor }, model, [firstGold])).toEqual({});
  });
});

describe('schema changes from metadata', () => {
  it('adds new fields automatically, asks before dropping, blocks type changes', async () => {
    const more = desiredTables([customer], [...fields, { object: 'crm.customer', key: 'notes', type: 'longText', label: 'Notes' }]);
    const plan = await syncSchema(t.owner, A, more);
    expect(plan.steps.map((s) => s.description)).toEqual(['add crm.customer.notes']);
    expect(await code(syncSchema(t.owner, A, desiredTables([customer], fields)))).toBe('DESTRUCTIVE_CHANGE_NEEDS_APPROVAL');
    const changed = desiredTables(
      [customer],
      fields
        .map((f) => (f.key === 'email' ? { ...f, type: 'integer' as const } : f))
        .concat([{ object: 'crm.customer', key: 'notes', type: 'longText', label: 'Notes' }]),
    );
    expect(await code(syncSchema(t.owner, A, changed))).toBe('VALIDATION_FAILED');
    const dropped = await syncSchema(t.owner, A, desiredTables([customer], fields), { approveDestructive: true });
    expect(dropped.steps.map((s) => s.description)).toEqual(['drop column crm__customer.notes']);
  });
});
