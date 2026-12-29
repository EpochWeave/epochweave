import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Actor, FieldProps, ObjectProps } from '@ew/shared/contracts';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import { desiredTables, RecordRepository, syncSchema, type ObjectModel } from '../../src';

// Report queries: grouped totals over a join one level deep, in one statement.
const A = '00000000-0000-7000-8000-0000000033a1';
const B = '00000000-0000-7000-8000-0000000033b1';
const me: Actor = { type: 'user', id: '00000000-0000-7000-8000-0000000033c1' };

const objs: ObjectProps[] = [
  { key: 'rp.account', labelSingular: 'Account', labelPlural: 'Accounts' },
  { key: 'rp.entry', labelSingular: 'Entry', labelPlural: 'Entries' },
  { key: 'rp.line', labelSingular: 'Line', labelPlural: 'Lines' },
];
const fields: FieldProps[] = [
  { object: 'rp.account', key: 'code', type: 'text', label: 'Code' },
  {
    object: 'rp.account',
    key: 'type',
    type: 'select',
    label: 'Type',
    options: [
      { id: 'asset', label: 'Asset' },
      { id: 'income', label: 'Income' },
    ],
  },
  { object: 'rp.entry', key: 'date', type: 'date', label: 'Date' },
  { object: 'rp.entry', key: 'status', type: 'status', label: 'Status' },
  { object: 'rp.line', key: 'entry', type: 'relation', label: 'Entry', target: 'rp.entry', parent: true },
  { object: 'rp.line', key: 'account', type: 'relation', label: 'Account', target: 'rp.account' },
  { object: 'rp.line', key: 'debit', type: 'money', label: 'Debit' },
  { object: 'rp.line', key: 'credit', type: 'money', label: 'Credit' },
];
const tables = desiredTables(objs, fields);
const model = (key: string): ObjectModel => {
  const o = objs.find((x) => x.key === key);
  const table = tables.find((x) => x.object === key);
  if (!o || !table) throw new Error(key);
  return { object: o, fields: fields.filter((f) => f.object === key), table };
};
const account = model('rp.account');
const entry = model('rp.entry');
const line = model('rp.line');
const kes = (amount: string) => ({ amount, currency: 'KES' });

let t: TestDatabase;
let repo: RecordRepository;
const ctx = { tenantId: A, actor: me };
let cash: string;
let sales: string;
let postedDec: string;

beforeAll(async () => {
  t = await createTestDatabase();
  for (const id of [A, B]) {
    await t.db.provisionTenant(id, id);
    await syncSchema(t.owner, id, tables);
  }
  repo = new RecordRepository(t.db);
  cash = (await repo.create(ctx, account, { code: '1000', type: 'asset' })).id;
  sales = (await repo.create(ctx, account, { code: '4000', type: 'income' })).id;
  const add = async (date: string, status: string, amount: string): Promise<string> => {
    const e = await repo.create(ctx, entry, { date, status });
    await repo.create(ctx, line, { entry: e.id, account: cash, debit: kes(amount) });
    await repo.create(ctx, line, { entry: e.id, account: sales, credit: kes(amount) });
    return e.id;
  };
  postedDec = await add('2026-12-10', 'posted', '100');
  await add('2026-11-05', 'posted', '40.50');
  await add('2026-12-20', 'draft', '999');
});
afterAll(async () => {
  await t.drop();
});

const posted = [{ field: 'status', op: 'eq' as const, value: 'posted', via: { relation: 'entry', model: entry } }];

describe('grouped totals', () => {
  it('total posted lines per account, leaving drafts out, in exact decimals', async () => {
    const rows = await repo.groups(ctx, line, {
      groupBy: [{ field: 'account' }],
      sums: [
        { name: 'debit', field: 'debit' },
        { name: 'credit', field: 'credit' },
      ],
      filter: posted,
    });
    const by = new Map(rows.map((r) => [r.keys[0], r]));
    expect(by.get(cash)).toMatchObject({ sums: { debit: '140.50', credit: null }, currencies: { debit: 'KES', credit: null }, count: 2 });
    expect(by.get(sales)).toMatchObject({ sums: { debit: null, credit: '140.50' }, count: 2 });
  });

  it('filter and group by fields of the related records, in one statement', async () => {
    const spy = vi.spyOn(pg.Client.prototype, 'query');
    const rows = await repo.groups(ctx, line, {
      groupBy: [{ field: 'type', via: { relation: 'account', model: account } }],
      sums: [{ name: 'credit', field: 'credit' }],
      filter: [...posted, { field: 'date', op: 'gte', value: '2026-12-01', via: { relation: 'entry', model: entry } }],
    });
    const statements = spy.mock.calls.filter(([q]) => typeof q === 'string' && q.includes('rp__line'));
    spy.mockRestore();
    expect(statements.length).toBe(1);
    expect(rows.map((r) => [r.keys[0], r.sums['credit']])).toEqual([
      ['asset', null],
      ['income', '100'],
    ]);
  });

  it('leave out rows whose related record the reader may not open, and show other tenants nothing', async () => {
    const rows = await repo.groups(ctx, line, {
      groupBy: [],
      sums: [{ name: 'debit', field: 'debit' }],
      filter: posted,
      relatedRestrict: { entry: { ids: [postedDec] } },
    });
    expect(rows).toEqual([{ keys: [], sums: { debit: '100' }, currencies: { debit: 'KES' }, count: 2 }]);
    const elsewhere = await repo.groups({ tenantId: B, actor: me }, line, {
      groupBy: [],
      sums: [{ name: 'debit', field: 'debit' }],
      filter: [],
    });
    expect(elsewhere[0]?.count).toBe(0);
  });

  it('refuse adding up two currencies, unknown fields and relations', async () => {
    const e = await repo.create(ctx, entry, { date: '2026-12-11', status: 'posted' });
    await repo.create(ctx, line, { entry: e.id, account: cash, debit: { amount: '5', currency: 'USD' } });
    const sum = (q: Parameters<RecordRepository['groups']>[2]) =>
      repo.groups(ctx, line, q).then(
        () => 'OK',
        (x: unknown) => (x instanceof DomainError ? x.message : String(x)),
      );
    expect(await sum({ groupBy: [], sums: [{ name: 'debit', field: 'debit' }], filter: posted })).toContain('several currencies');
    expect(await sum({ groupBy: [{ field: 'nope' }], sums: [], filter: [] })).toContain('no field');
    expect(await sum({ groupBy: [{ field: 'code', via: { relation: 'entry', model: account } }], sums: [], filter: [] })).toContain(
      'no relation',
    );
  });
});

describe('finding records by id', () => {
  it('matches the record, and nothing for an id that is not one', async () => {
    const found = await repo.list(ctx, account, { filter: [{ field: 'id', op: 'eq', value: cash }] });
    expect(found.records.map((r) => r.id)).toEqual([cash]);
    expect((await repo.list(ctx, account, { filter: [{ field: 'id', op: 'in', value: [cash, sales] }] })).records.length).toBe(2);
    expect((await repo.list(ctx, account, { filter: [{ field: 'id', op: 'eq', value: 'not-an-id' }] })).records).toEqual([]);
  });

  it('leave one record out of grouped totals', async () => {
    const all = await repo.groups(ctx, account, { groupBy: [], sums: [], filter: [] });
    const others = await repo.groups(ctx, account, { groupBy: [], sums: [], filter: [], exclude: cash });
    expect((all[0]?.count ?? 0) - (others[0]?.count ?? 0)).toBe(1);
  });
});
