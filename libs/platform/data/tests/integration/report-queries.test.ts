import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor, FieldProps, ObjectProps } from '@ew/shared/contracts';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { desiredTables, RecordRepository, syncSchema, type ObjectModel } from '../../src';

// Report blocks' queries: date buckets in the workspace's time zone, every aggregate kind,
// conditional measures (also on a related record's field), ordering by a measure and top N.
const A = '00000000-0000-7000-8000-0000000044a1';
const me: Actor = { type: 'user', id: '00000000-0000-7000-8000-0000000044c1' };

const objs: ObjectProps[] = [
  { key: 'rq.customer', labelSingular: 'Customer', labelPlural: 'Customers' },
  { key: 'rq.order', labelSingular: 'Order', labelPlural: 'Orders' },
];
const fields: FieldProps[] = [
  { object: 'rq.customer', key: 'name', type: 'text', label: 'Name' },
  { object: 'rq.customer', key: 'region', type: 'text', label: 'Region' },
  { object: 'rq.order', key: 'customer', type: 'relation', label: 'Customer', target: 'rq.customer' },
  { object: 'rq.order', key: 'date', type: 'date', label: 'Date' },
  { object: 'rq.order', key: 'placedAt', type: 'datetime', label: 'Placed at' },
  { object: 'rq.order', key: 'amount', type: 'money', label: 'Amount' },
  { object: 'rq.order', key: 'items', type: 'integer', label: 'Items' },
  { object: 'rq.order', key: 'status', type: 'text', label: 'Status' },
];
const tables = desiredTables(objs, fields);
const model = (key: string): ObjectModel => {
  const o = objs.find((x) => x.key === key);
  const table = tables.find((x) => x.object === key);
  if (!o || !table) throw new Error(key);
  return { object: o, fields: fields.filter((f) => f.object === key), table };
};
const customer = model('rq.customer');
const order = model('rq.order');
const kes = (amount: string) => ({ amount, currency: 'KES' });

let t: TestDatabase;
let repo: RecordRepository;
const ctx = { tenantId: A, actor: me };
const ids: Record<string, string> = {};

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.provisionTenant(A, A);
  await syncSchema(t.owner, A, tables);
  repo = new RecordRepository(t.db);
  for (const [name, region] of [
    ['Mama Mboga', 'nairobi'],
    ['Riverside Hotel', 'coast'],
    ['Kilimani School', 'nairobi'],
  ] as const)
    ids[name] = (await repo.create(ctx, customer, { name, region })).id;
  const add = (who: string, date: string, placedAt: string, amount: string, items: number, status: string) =>
    repo.create(ctx, order, { customer: ids[who], date, placedAt, amount: kes(amount), items, status });
  // 21:30 UTC on Monday 7 December is 00:30 on Tuesday 8 December in Nairobi (UTC+3).
  await add('Mama Mboga', '2026-12-08', '2026-12-07T21:30:00Z', '100.00', 2, 'paid');
  await add('Mama Mboga', '2026-12-15', '2026-12-15T09:10:00Z', '250.50', 5, 'paid');
  await add('Riverside Hotel', '2026-12-20', '2026-12-20T09:45:00Z', '1000.00', 10, 'open');
  await add('Kilimani School', '2026-10-02', '2026-10-02T06:00:00Z', '40.00', 1, 'paid');
  await add('Riverside Hotel', '2026-10-30', '2026-10-30T13:00:00Z', '60.00', 3, 'open');
});
afterAll(async () => {
  await t.drop();
});

describe('report queries', () => {
  it('buckets by month with every kind of measure, exactly', async () => {
    const rows = await repo.groups(ctx, order, {
      groupBy: [{ field: 'date', bucket: 'month' }],
      sums: [{ name: 'sales', field: 'amount' }],
      measures: [
        { name: 'orders', op: 'count' },
        { name: 'average', op: 'avg', field: 'amount' },
        { name: 'smallest', op: 'min', field: 'amount' },
        { name: 'largest', op: 'max', field: 'amount' },
        { name: 'customers', op: 'countDistinct', field: 'customer' },
        { name: 'items', op: 'sum', field: 'items' },
        { name: 'averageItems', op: 'avg', field: 'items' },
      ],
      filter: [],
    });
    expect(rows.map((r) => [r.keys[0], r.sums])).toEqual([
      [
        '2026-10-01',
        {
          sales: '100.00',
          orders: '2',
          average: '50.00',
          smallest: '40.00',
          largest: '60.00',
          customers: '2',
          items: '4',
          averageItems: '2.000000',
        },
      ],
      [
        '2026-12-01',
        {
          sales: '1350.50',
          orders: '3',
          average: '450.17',
          smallest: '100.00',
          largest: '1000.00',
          customers: '2',
          items: '17',
          averageItems: '5.666667',
        },
      ],
    ]);
    expect(rows[1]?.currencies).toMatchObject({
      sales: 'KES',
      average: 'KES',
      smallest: 'KES',
      largest: 'KES',
      orders: null,
      customers: null,
    });
  });

  it('takes weekday and hour buckets of date-times on the workspace’s clock', async () => {
    const q = (timeZone?: string) =>
      repo.groups(ctx, order, {
        groupBy: [
          { field: 'placedAt', bucket: 'weekday' },
          { field: 'placedAt', bucket: 'hour' },
        ],
        sums: [],
        measures: [{ name: 'orders', op: 'count' }],
        filter: [{ field: 'customer', op: 'eq', value: ids['Mama Mboga'] }],
        ...(timeZone !== undefined ? { timeZone } : {}),
      });
    // Nairobi: Tuesday 00:00 and Tuesday 12:00. UTC: Monday 21:00 and Tuesday 09:00.
    expect((await q('Africa/Nairobi')).map((r) => r.keys)).toEqual([
      [2, 0],
      [2, 12],
    ]);
    expect((await q()).map((r) => r.keys)).toEqual([
      [1, 21],
      [2, 9],
    ]);
    const days = await repo.groups(ctx, order, {
      groupBy: [{ field: 'placedAt', bucket: 'day' }],
      sums: [],
      measures: [{ name: 'orders', op: 'count' }],
      filter: [{ field: 'customer', op: 'eq', value: ids['Mama Mboga'] }],
      timeZone: 'Africa/Nairobi',
    });
    expect(days.map((r) => r.keys[0])).toEqual(['2026-12-08', '2026-12-15']);
  });

  it('counts conditionally: on the object’s own fields and on a related record’s', async () => {
    const [row] = await repo.groups(ctx, order, {
      groupBy: [],
      sums: [],
      measures: [
        { name: 'all', op: 'count' },
        { name: 'paid', op: 'count', filter: [{ field: 'status', op: 'eq', value: 'paid' }] },
        { name: 'paidSales', op: 'sum', field: 'amount', filter: [{ field: 'status', op: 'eq', value: 'paid' }] },
        {
          name: 'coastSales',
          op: 'sum',
          field: 'amount',
          filter: [{ field: 'region', op: 'eq', value: 'coast', via: { relation: 'customer', model: customer } }],
        },
        { name: 'none', op: 'sum', field: 'amount', filter: [{ field: 'status', op: 'eq', value: 'void' }] },
      ],
      filter: [],
    });
    expect(row?.sums).toEqual({ all: '5', paid: '3', paidSales: '390.50', coastSales: '1060.00', none: null });
    expect(row?.currencies['none']).toBeNull();
  });

  it('orders by a measure and keeps the top rows without refusing the rest', async () => {
    const rows = await repo.groups(ctx, order, {
      groupBy: [{ field: 'customer' }],
      sums: [{ name: 'sales', field: 'amount' }],
      filter: [],
      orderBy: { measure: 'sales', direction: 'desc' },
      top: 2,
      limit: 1,
    });
    expect(rows.map((r) => [r.keys[0], r.sums['sales']])).toEqual([
      [ids['Riverside Hotel'], '1060.00'],
      [ids['Mama Mboga'], '350.50'],
    ]);
  });

  it('refuses buckets that do not fit the field', async () => {
    await expect(
      repo.groups(ctx, order, {
        groupBy: [{ field: 'status', bucket: 'month' }],
        sums: [],
        measures: [{ name: 'n', op: 'count' }],
        filter: [],
      }),
    ).rejects.toThrow(/Only dates/);
    await expect(
      repo.groups(ctx, order, {
        groupBy: [{ field: 'date', bucket: 'hour' }],
        sums: [],
        measures: [{ name: 'n', op: 'count' }],
        filter: [],
      }),
    ).rejects.toThrow(/Only date-times/);
    await expect(
      repo.groups(ctx, order, { groupBy: [], sums: [], measures: [{ name: 'n', op: 'avg', field: 'status' }], filter: [] }),
    ).rejects.toThrow(/cannot be added up/);
  });
});
