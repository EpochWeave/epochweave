import { describe, expect, it } from 'vitest';
import type { FieldProps, ObjectProps, ReportProps } from '@ew/shared/contracts';
import { desiredTables, type GroupQuery, type GroupRow, type ObjectModel } from '@ew/platform/data';
import { dec, previousPeriod, runReport, type ReportData } from '../../src';

describe('decimal cells', () => {
  it('add, negate and compare exactly', () => {
    expect(dec.add('0.1', '0.2')).toBe('0.3');
    expect(dec.add('1250.50', '-1250.5')).toBe('0');
    expect(dec.add(null, '5')).toBe('5');
    expect(dec.neg('-12.30')).toBe('12.3');
    expect(dec.add('99999999999999999999.99', '0.01')).toBe('100000000000000000000');
    expect([dec.sign('-0.01'), dec.sign('0.00'), dec.sign(null), dec.sign('3')]).toEqual([-1, 0, 0, 1]);
  });
});

describe('comparison periods', () => {
  it('are as long as the period just before it, or a year earlier for as-of reports', () => {
    expect(previousPeriod('range', { from: '2026-12-01', to: '2026-12-31' })).toEqual({ from: '2026-10-31', to: '2026-11-30' });
    expect(previousPeriod('range', { from: '2026-01-01', to: '2026-12-31' })).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(previousPeriod('asOf', { to: '2026-12-31' })).toEqual({ to: '2025-12-31' });
  });
});

const objs: ObjectProps[] = [
  { key: 'r.account', labelSingular: 'Account', labelPlural: 'Accounts', titleField: 'name' },
  { key: 'r.line', labelSingular: 'Line', labelPlural: 'Lines' },
];
const fields: FieldProps[] = [
  { object: 'r.account', key: 'name', type: 'text', label: 'Name' },
  {
    object: 'r.account',
    key: 'type',
    type: 'select',
    label: 'Type',
    options: [
      { id: 'income', label: 'Income' },
      { id: 'expense', label: 'Expense' },
    ],
  },
  { object: 'r.line', key: 'account', type: 'relation', label: 'Account', target: 'r.account' },
  { object: 'r.line', key: 'date', type: 'date', label: 'Date' },
  { object: 'r.line', key: 'debit', type: 'money', label: 'Debit' },
  { object: 'r.line', key: 'credit', type: 'money', label: 'Credit' },
];
const tables = desiredTables(objs, fields);
const models = new Map<string, ObjectModel>(
  objs.map((o) => {
    const table = tables.find((t) => t.object === o.key);
    if (!table) throw new Error(o.key);
    return [o.key, { object: o, fields: fields.filter((f) => f.object === o.key), table }];
  }),
);
const row = (key: string | null, debit: string | null, credit: string | null): GroupRow => ({
  keys: key === null ? [] : [key],
  sums: { debit, credit },
  currencies: { debit: debit !== null ? 'KES' : null, credit: credit !== null ? 'KES' : null },
  count: 1,
});
/** Lines as a ledger would hold them; the fake answers each grouped query from them. */
const ledger: { account: string; type: string; date: string; debit?: string; credit?: string }[] = [
  { account: 'sales', type: 'income', date: '2026-12-05', credit: '1000' },
  { account: 'services', type: 'income', date: '2026-12-06', credit: '250.50' },
  { account: 'rent', type: 'expense', date: '2026-12-07', debit: '400' },
  { account: 'sales', type: 'income', date: '2026-11-20', credit: '600' },
];
const data = (queries: GroupQuery[]): ReportData => ({
  model: (o) => models.get(o),
  restrict: () => Promise.resolve(undefined),
  relatedRestrict: () => Promise.resolve({}),
  labels: (_m, ids) => Promise.resolve(new Map(ids.map((id) => [id, id.charAt(0).toUpperCase() + id.slice(1)]))),
  groups: (_m, q) => {
    queries.push(q);
    const type = q.filter.find((f) => f.field === 'type')?.value;
    const from = q.filter.find((f) => f.field === 'date' && f.op === 'gte')?.value as string | undefined;
    const to = q.filter.find((f) => f.field === 'date' && f.op === 'lte')?.value as string;
    const hit = ledger.filter((l) => (type === undefined || l.type === type) && (from === undefined || l.date >= from) && l.date <= to);
    const by = new Map<string | null, GroupRow>();
    for (const l of hit) {
      const key = q.groupBy.length > 0 ? l.account : null;
      const cur = by.get(key) ?? row(key, null, null);
      by.set(key, row(key, dec.add(cur.sums['debit'] ?? null, l.debit ?? null), dec.add(cur.sums['credit'] ?? null, l.credit ?? null)));
    }
    return Promise.resolve([...by.values()]);
  },
});
const pnl: ReportProps = {
  name: 'Profit and loss',
  object: 'r.line',
  date: 'date',
  period: 'range',
  sums: { debit: 'debit', credit: 'credit' },
  value: { add: ['debit'], subtract: ['credit'] },
  columns: [
    { id: 'now', label: 'This period', show: 'value' },
    { id: 'before', label: 'Previous period', show: 'value', when: 'previous' },
  ],
  elements: [
    {
      id: 'income',
      kind: 'section',
      label: 'Income',
      filter: [{ field: 'account.type', op: 'eq', value: 'income' }],
      by: 'account',
      sign: -1,
    },
    { id: 'expenses', kind: 'section', label: 'Expenses', filter: [{ field: 'account.type', op: 'eq', value: 'expense' }], by: 'account' },
    { id: 'net', kind: 'total', label: 'Net profit', of: [{ row: 'income' }, { row: 'expenses', sign: -1 }] },
  ],
};

describe('running a report', () => {
  it('signs sections, totals them, and fills the comparison column', async () => {
    const queries: GroupQuery[] = [];
    const r = await runReport('report:r.pnl', pnl, { from: '2026-12-01', to: '2026-12-31' }, data(queries));
    expect(r.currency).toBe('KES');
    expect(r.previous).toEqual({ from: '2026-10-31', to: '2026-11-30' });
    const [income, expenses, net] = r.rows;
    expect(income?.lines.map((l) => [l.label, l.cells['now'], l.cells['before']])).toEqual([
      ['Sales', '1000', '600'],
      ['Services', '250.5', null],
    ]);
    expect(income?.cells).toEqual({ now: '1250.5', before: '600' });
    expect(expenses?.cells).toEqual({ now: '400', before: null });
    expect(net).toMatchObject({ kind: 'total', label: 'Net profit', cells: { now: '850.5', before: '600' } });
    expect(income?.lines[0]?.record).toEqual({ object: 'r.account', id: 'sales' });
    // One grouped query per section and period: two sections, two periods.
    expect(queries.length).toBe(4);
  });

  it('splits a trial balance into debit and credit columns by sign', async () => {
    const tb: ReportProps = {
      ...pnl,
      name: 'Trial balance',
      period: 'asOf',
      columns: [
        { id: 'dr', label: 'Debit', show: 'positive' },
        { id: 'cr', label: 'Credit', show: 'negative' },
      ],
      elements: [
        { id: 'accounts', kind: 'section', label: 'Accounts', by: 'account' },
        { id: 'total', kind: 'total', label: 'Total', of: [{ row: 'accounts' }] },
      ],
    };
    const r = await runReport('report:r.tb', tb, { to: '2026-12-31' }, data([]));
    expect(r.rows[0]?.lines.map((l) => [l.label, l.cells['dr'], l.cells['cr']])).toEqual([
      ['Rent', '400', null],
      ['Sales', null, '1600'],
      ['Services', null, '250.5'],
    ]);
    expect(r.rows[1]?.cells).toEqual({ dr: '400', cr: '1850.5' });
  });

  it('turns days relative to the report’s date into days of the period it is run for', async () => {
    const aging: ReportProps = {
      ...pnl,
      period: 'asOf',
      columns: [{ id: 'now', label: 'Balance', show: 'value' }],
      elements: [{ id: 'late', kind: 'section', label: '1-30 days', filter: [{ field: 'date', op: 'gte', value: { days: -30 } }] }],
    };
    const queries: GroupQuery[] = [];
    await runReport('report:r.aging', aging, { to: '2026-12-31' }, data(queries));
    expect(queries[0]?.filter.find((f) => f.field === 'date' && f.op === 'gte')?.value).toBe('2026-12-01');
  });

  it('refuses a range report without its first day, and a period that ends before it starts', async () => {
    await expect(runReport('report:r.pnl', pnl, { to: '2026-12-31' }, data([]))).rejects.toThrow('first day');
    await expect(runReport('report:r.pnl', pnl, { from: '2026-12-31', to: '2026-12-01' }, data([]))).rejects.toThrow('end on or after');
  });
});
