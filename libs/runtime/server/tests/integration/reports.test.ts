/**
 * Report blocks end to end (ADR 0024) on real Postgres, OpenFGA and the engine: groups datasets
 * bucketed by month (every month shown), weekday and hour on the workspace's clock, every measure
 * kind, conditional measures, formulas (a division by zero gives an empty value), top N with
 * Other, comparison with last year, records datasets, read restrictions, and the pipeline refusing
 * a block that does not fit its dataset.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext, GroupsResult, RecordsResult, ReportResult } from '@ew/platform/commands';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-24T08:00:00Z'));
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;
let rep: string;

const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = <T = unknown>(command: string, input: unknown, as = owner): Promise<T> =>
  p.bus.execute(ctxOf(as), command, input) as Promise<T>;
async function failure(x: Promise<unknown>): Promise<{ code?: string; message?: string; details?: unknown }> {
  try {
    await x;
    return {};
  } catch (e) {
    return e as { code?: string; message?: string; details?: unknown };
  }
}
const def = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
const field = (object: string, key: string, type: string, extra: Record<string, unknown> = {}) =>
  def(`field:${object}.${key}`, 'field', { object, key, type, label: key.charAt(0).toUpperCase() + key.slice(1), ...extra });
const kes = (amount: string) => ({ amount, currency: 'KES' });
let version = 0;
async function apply(ops: unknown[]): Promise<void> {
  const r = await run<{ version: number }>('metadata.apply', {
    expectedVersion: version,
    changeSet: { title: 'Reports', source: 'user', ops },
  });
  version = r.version;
}

const orders = {
  kind: 'groups',
  object: 'custom.order',
  date: 'date',
  filter: [{ field: 'status', op: 'neq', value: 'void' }],
  dimensions: [{ id: 'month', field: 'date', bucket: 'month' }],
  measures: [
    { id: 'sales', label: 'Sales', op: 'sum', field: 'amount' },
    { id: 'cost', label: 'Cost', op: 'sum', field: 'cost' },
    { id: 'orders', label: 'Orders', op: 'count' },
    { id: 'average', label: 'Average order', op: 'avg', field: 'amount' },
    { id: 'largest', label: 'Largest order', op: 'max', field: 'amount' },
    { id: 'customers', label: 'Customers', op: 'countDistinct', field: 'customer' },
    { id: 'paid', label: 'Paid orders', op: 'count', filter: [{ field: 'status', op: 'eq', value: 'paid' }] },
  ],
  formulas: [
    { id: 'margin', label: 'Margin', formula: 'sales - cost' },
    { id: 'marginRate', label: 'Margin %', formula: 'AMOUNT(margin) / AMOUNT(sales) * 100', format: 'percent' },
  ],
  cumulative: [],
};

beforeAll(async () => {
  t = await createTestDatabase();
  const o = t.db.owner.options as { connectionString: string };
  const a = t.db.app.options as { connectionString: string };
  p = await createPlatform({
    ownerUrl: o.connectionString,
    appUrl: a.connectionString,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-reports-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
  });
  const s = await p.identity.signUp({ email: 'owner@reports.test', password: PASS, displayName: 'Owner', workspaceName: 'Reports' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  await run('workspace.update', { locale: { timeZone: 'Africa/Nairobi', baseCurrency: 'KES' } });
  await apply([
    def('object:custom.customer', 'object', {
      key: 'custom.customer',
      labelSingular: 'Customer',
      labelPlural: 'Customers',
      titleField: 'name',
    }),
    field('custom.customer', 'name', 'text'),
    field('custom.customer', 'region', 'select', {
      options: [
        { id: 'coast', label: 'Coast' },
        { id: 'nairobi', label: 'Nairobi' },
      ],
    }),
    def('object:custom.order', 'object', { key: 'custom.order', labelSingular: 'Order', labelPlural: 'Orders', titleField: 'ref' }),
    field('custom.order', 'ref', 'text'),
    field('custom.order', 'customer', 'relation', { target: 'custom.customer' }),
    field('custom.order', 'date', 'date'),
    field('custom.order', 'placedAt', 'datetime'),
    field('custom.order', 'amount', 'money'),
    field('custom.order', 'cost', 'money'),
    field('custom.order', 'status', 'select', {
      options: [
        { id: 'open', label: 'Open' },
        { id: 'paid', label: 'Paid' },
        { id: 'void', label: 'Void' },
      ],
    }),
  ]);
  const customer = async (name: string, region: string) =>
    (await run<{ id: string }>('records.create', { object: 'custom.customer', values: { name, region } })).id;
  const mama = await customer('Mama Mboga', 'nairobi');
  const river = await customer('Riverside Hotel', 'coast');
  const school = await customer('Kilimani School', 'nairobi');
  const juja = await customer('Juja Hardware', 'nairobi');
  const order = (ref: string, c: string, date: string, placedAt: string, amount: string, cost: string, status: string) =>
    run('records.create', {
      object: 'custom.order',
      values: { ref, customer: c, date, placedAt, amount: kes(amount), cost: kes(cost), status },
    });
  // 2026: October, November (nothing), December. 2025: December, for the comparison.
  await order('A1', mama, '2026-10-05', '2026-10-05T06:00:00Z', '1000.00', '600.00', 'paid');
  await order('A2', river, '2026-10-20', '2026-10-20T13:00:00Z', '500.00', '200.00', 'open');
  await order('A3', mama, '2026-12-01', '2026-11-30T21:30:00Z', '300.00', '300.00', 'paid'); // Tuesday 00:30 in Nairobi
  await order('A4', school, '2026-12-10', '2026-12-10T09:00:00Z', '2000.00', '1500.00', 'paid');
  await order('A5', juja, '2026-12-11', '2026-12-11T09:30:00Z', '100.00', '40.00', 'open');
  await order('A6', river, '2026-12-12', '2026-12-12T10:00:00Z', '9999.00', '0.00', 'void');
  await order('B1', river, '2025-12-15', '2025-12-15T09:00:00Z', '800.00', '500.00', 'paid');
});
afterAll(async () => {
  await p.close();
  await t.drop();
});

const groups = (r: ReportResult, id: string) => r.datasets[id] as GroupsResult;

describe('report blocks', () => {
  it('buckets by month showing every month, with exact measures, conditional counts and formulas', async () => {
    await apply([
      def('report:custom.sales', 'report', {
        name: 'Sales',
        period: 'range',
        compare: 'none',
        datasets: { orders },
        elements: [
          { id: 'kpi', kind: 'kpi', dataset: 'orders', measures: ['sales'], options: { trend: true, compare: true } },
          { id: 'trend', kind: 'combo', dataset: 'orders', measures: ['sales', 'marginRate'], options: { lines: ['marginRate'] } },
        ],
      }),
    ]);
    const r = await run<ReportResult>('reports.run', { report: 'report:custom.sales', from: '2026-10-01', to: '2026-12-31' });
    const g = groups(r, 'orders');
    expect(g.rows.map((x) => [x.labels[0], x.values['sales'], x.values['orders'], x.values['paid'], x.values['marginRate']])).toEqual([
      ['Oct 2026', '1500.00', '2', '1', '46.666667'],
      ['Nov 2026', '0', '0', '0', null],
      ['Dec 2026', '2400.00', '3', '2', '23.333333'],
    ]);
    expect(g.total.values).toMatchObject({
      sales: '3900.00',
      orders: '5',
      average: '780.00',
      largest: '2000.00',
      customers: '4',
      paid: '3',
      margin: '1260',
      marginRate: '32.307692',
    });
    expect(g.measures.find((m) => m.id === 'sales')).toEqual({ id: 'sales', label: 'Sales', format: 'money', currency: 'KES' });
    expect(g.measures.find((m) => m.id === 'marginRate')).toMatchObject({ format: 'percent', currency: null });
    expect(g.measures.find((m) => m.id === 'margin')).toMatchObject({ format: 'money', currency: 'KES' });
    expect(r.blocks.map((b) => b.id)).toEqual(['kpi', 'trend']);
  });

  it('compares with the same months last year, bucket by bucket', async () => {
    const r = await run<ReportResult>('reports.run', {
      report: 'report:custom.sales',
      from: '2026-12-01',
      to: '2026-12-31',
      compare: 'lastYear',
    });
    expect(r.previous).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    const g = groups(r, 'orders');
    expect(g.rows.map((x) => [x.labels[0], x.values['sales'], x.previous?.['sales']])).toEqual([['Dec 2026', '2400.00', '800.00']]);
    expect(g.total.previous?.['sales']).toBe('800.00');
  });

  it('groups by weekday and hour on the workspace’s clock, and ranks the top customers with Other', async () => {
    await apply([
      def('report:custom.when', 'report', {
        name: 'When and who',
        period: 'range',
        datasets: {
          when: {
            kind: 'groups',
            object: 'custom.order',
            date: 'date',
            dimensions: [
              { id: 'weekday', field: 'placedAt', bucket: 'weekday' },
              { id: 'hour', field: 'placedAt', bucket: 'hour' },
            ],
            measures: [{ id: 'orders', label: 'Orders', op: 'count' }],
          },
          who: {
            kind: 'groups',
            object: 'custom.order',
            date: 'date',
            filter: [{ field: 'status', op: 'neq', value: 'void' }],
            dimensions: [{ id: 'customer', field: 'customer' }],
            measures: [{ id: 'sales', label: 'Sales', op: 'sum', field: 'amount' }],
            sort: { by: 'sales', direction: 'desc' },
            top: 2,
            other: true,
          },
          region: {
            kind: 'groups',
            object: 'custom.order',
            date: 'date',
            dimensions: [{ id: 'region', field: 'customer.region' }],
            measures: [{ id: 'orders', label: 'Orders', op: 'count' }],
          },
          biggest: {
            kind: 'records',
            object: 'custom.order',
            date: 'date',
            fields: ['ref', 'customer', 'amount', 'status'],
            sort: { field: 'amount', direction: 'desc' },
            limit: 2,
          },
        },
        elements: [
          { id: 'heat', kind: 'heatmap', dataset: 'when' },
          { id: 'top', kind: 'bar', dataset: 'who', options: { horizontal: true } },
          { id: 'share', kind: 'donut', dataset: 'region' },
          { id: 'list', kind: 'table', dataset: 'biggest' },
        ],
      }),
    ]);
    const r = await run<ReportResult>('reports.run', { report: 'report:custom.when', from: '2026-12-01', to: '2026-12-31' });
    const when = groups(r, 'when');
    // A3 was placed at 21:30 UTC on Monday 30 November: 00:30 on Tuesday 1 December in Nairobi.
    expect(when.rows.find((x) => x.keys[0] === '2' && x.keys[1] === '0')?.values['orders']).toBe('1');
    expect(when.rows.map((x) => x.labels.join(' ')).sort()).toEqual(['Fri 12:00', 'Sat 13:00', 'Thu 12:00', 'Tue 00:00']);
    const who = groups(r, 'who');
    expect(who.rows.map((x) => [x.labels[0], x.values['sales']])).toEqual([
      ['Kilimani School', '2000.00'],
      ['Mama Mboga', '300.00'],
      ['Other', '100.00'],
    ]);
    expect(who.rows[0]?.record).toMatchObject({ object: 'custom.customer' });
    expect(who.rows[2]?.record).toBeUndefined();
    expect(groups(r, 'region').rows.map((x) => [x.labels[0], x.values['orders']])).toEqual([
      ['Coast', '1'],
      ['Nairobi', '3'],
    ]);
    const list = r.datasets['biggest'] as RecordsResult;
    expect(list.records.map((x) => [x.values['ref'], x.labels['customer'], x.labels['status']])).toEqual([
      ['A6', 'Riverside Hotel', 'Void'],
      ['A4', 'Kilimani School', 'Paid'],
    ]);
  });

  it('counts only what the reader may read', async () => {
    await run('roles.define', {
      role: {
        key: 'rep',
        label: 'Sales rep',
        grants: { objects: { 'custom.order': { read: 'own', create: true }, 'custom.customer': { read: 'all' } } },
      },
    });
    const inv = await run<{ token: string }>('members.invite', { email: 'rep@reports.test', role: 'rep' });
    const u = await p.identity.signUp({ email: 'rep@reports.test', password: PASS, displayName: 'Rep', workspaceName: 'X' });
    await p.identity.acceptInvitation(inv.token, u.session.user);
    await p.access.flush();
    rep = u.session.user.id;
    const customers = await run<{ records: { id: string }[] }>('records.list', { object: 'custom.customer', limit: 1 });
    await run(
      'records.create',
      {
        object: 'custom.order',
        values: {
          ref: 'R1',
          customer: customers.records[0]?.id,
          date: '2026-12-05',
          amount: kes('70.00'),
          cost: kes('10.00'),
          status: 'open',
        },
      },
      rep,
    );
    const r = await run<ReportResult>('reports.run', { report: 'report:custom.sales', from: '2026-12-01', to: '2026-12-31' }, rep);
    expect(groups(r, 'orders').total.values).toMatchObject({ sales: '70.00', orders: '1' });
  });

  it('refuses blocks that do not fit their dataset, and formulas that do not type', async () => {
    const bad = await failure(
      apply([
        def('report:custom.bad', 'report', {
          name: 'Bad',
          period: 'range',
          datasets: { orders: { ...orders, formulas: [{ id: 'x', label: 'X', formula: 'sales + orders' }] } },
          elements: [{ id: 'h', kind: 'heatmap', dataset: 'orders' }],
        }),
      ]),
    );
    expect(bad.code).toBe('VALIDATION_FAILED');
    const said = JSON.stringify(bad.details);
    expect(said).toMatch(/heatmap block needs a groups dataset with two dimensions/);
    expect(said).toMatch(/formula \\"x\\"/);
  });
});
