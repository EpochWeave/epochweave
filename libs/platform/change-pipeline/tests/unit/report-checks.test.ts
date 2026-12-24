import { describe, expect, it } from 'vitest';
import type { ResolvedComponent } from '@ew/platform/layering';
import { propsIssues, referenceIssues } from '../../src/domain/checks';

const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const field = (o: string, key: string, type = 'text', extra: Record<string, unknown> = {}) =>
  c(`field:${o}.${key}`, 'field', { object: o, key, type, label: key, ...extra });
const base = [
  c('object:t.account', 'object', { key: 't.account', labelSingular: 'Account', labelPlural: 'Accounts' }),
  field('t.account', 'code'),
  field('t.account', 'type', 'select'),
  c('object:t.entry', 'object', { key: 't.entry', labelSingular: 'Entry', labelPlural: 'Entries' }),
  field('t.entry', 'date', 'date'),
  field('t.entry', 'status', 'status'),
  c('object:t.line', 'object', { key: 't.line', labelSingular: 'Line', labelPlural: 'Lines' }),
  field('t.line', 'entry', 'relation', { target: 't.entry', parent: true }),
  field('t.line', 'account', 'relation', { target: 't.account' }),
  field('t.line', 'debit', 'money'),
  field('t.line', 'credit', 'money'),
  field('t.line', 'memo'),
];
const report = (extra: Record<string, unknown> = {}) =>
  c('report:t.pnl', 'report', {
    name: 'Profit and loss',
    object: 't.line',
    date: 'entry.date',
    period: 'range',
    filter: [{ field: 'entry.status', op: 'eq', value: 'posted' }],
    sums: { debit: 'debit', credit: 'credit' },
    value: { add: ['debit'], subtract: ['credit'] },
    columns: [{ id: 'now', label: 'This period', show: 'value' }],
    elements: [
      {
        id: 'income',
        kind: 'section',
        label: 'Income',
        filter: [{ field: 'account.type', op: 'eq', value: 'income' }],
        by: 'account',
        labelFields: ['code'],
        sign: -1,
      },
      { id: 'expense', kind: 'section', label: 'Expenses', filter: [{ field: 'account.type', op: 'eq', value: 'expense' }], by: 'account' },
      { id: 'net', kind: 'total', label: 'Net profit', of: [{ row: 'income' }, { row: 'expense', sign: -1 }] },
    ],
    ...extra,
  });
const codes = (issues: { code: string; message: string }[]) => issues.map((i) => `${i.code}: ${i.message}`);

describe('report checks', () => {
  it('accept a profit and loss over posted lines', () => {
    const all = new Map([...base, report()]);
    expect(referenceIssues(all)).toEqual([]);
    expect(propsIssues(all)).toEqual([]);
  });

  it('refuse wrong paths, sums, columns, row references and circular totals', () => {
    const all = new Map([
      ...base,
      report({
        date: 'entry.status',
        filter: [{ field: 'entry.nope', op: 'eq', value: 'x' }],
        sums: { debit: 'debit', words: 'memo' },
        value: { add: ['debit'], subtract: ['credit'] },
        columns: [{ id: 'now', label: 'Now', show: 'balance' }],
        elements: [
          { id: 'a', kind: 'section', label: 'A', by: 'memo.code', labelFields: ['name'] },
          { id: 't1', kind: 'total', label: 'T1', of: [{ row: 't2' }, { row: 'ghost' }] },
          { id: 't2', kind: 'total', label: 'T2', of: [{ row: 't1' }] },
        ],
      }),
    ]);
    expect(codes(referenceIssues(all))).toEqual([
      'BROKEN_REFERENCE: report:t.pnl: its date "entry.status" is not a date field',
      'BROKEN_REFERENCE: report:t.pnl: a filter: "nope" is not a field of t.entry',
      'BROKEN_REFERENCE: report:t.pnl: its sum "words" adds up "memo", which is not a number or money field of t.line',
      'BROKEN_REFERENCE: report:t.pnl: its value uses "credit", which is not one of its sums',
      'BROKEN_REFERENCE: report:t.pnl: column "now" shows "balance", which is not one of its sums',
      'BROKEN_REFERENCE: report:t.pnl: row "a" groups by: "memo" is not a relation of t.line',
      'BROKEN_REFERENCE: report:t.pnl: row "a" names its lines by "name", which its grouping does not have',
      'BROKEN_REFERENCE: report:t.pnl: total "t1" adds up "ghost", which is not a row',
      'BROKEN_REFERENCE: report:t.pnl: total "t1" adds itself up through other totals',
    ]);
  });
});
