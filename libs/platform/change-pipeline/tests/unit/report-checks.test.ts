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
  field('t.entry', 'postedAt', 'datetime'),
  field('t.entry', 'status', 'status'),
  c('object:t.line', 'object', { key: 't.line', labelSingular: 'Line', labelPlural: 'Lines' }),
  field('t.line', 'entry', 'relation', { target: 't.entry', parent: true }),
  field('t.line', 'account', 'relation', { target: 't.account' }),
  field('t.line', 'debit', 'money'),
  field('t.line', 'credit', 'money'),
  field('t.line', 'memo'),
];
const statement = {
  kind: 'statement',
  object: 't.line',
  date: 'entry.date',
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
};
const monthly = {
  kind: 'groups',
  object: 't.line',
  date: 'entry.date',
  dimensions: [{ id: 'month', field: 'entry.date', bucket: 'month' }],
  measures: [
    { id: 'income', label: 'Income', op: 'sum', field: 'credit', filter: [{ field: 'account.type', op: 'eq', value: 'income' }] },
    { id: 'lines', label: 'Lines', op: 'count' },
  ],
  formulas: [{ id: 'perLine', label: 'Per line', formula: 'AMOUNT(income) / lines' }],
};
const report = (datasets: Record<string, unknown>, elements: Record<string, unknown>[]) =>
  c('report:t.pnl', 'report', { name: 'Profit and loss', period: 'range', datasets, elements });
const codes = (issues: { code: string; message: string }[]) => issues.map((i) => `${i.code}: ${i.message}`);

describe('report checks', () => {
  it('accept datasets and blocks that fit them', () => {
    const all = new Map([
      ...base,
      report(
        { pl: statement, monthly, byAccount: { ...monthly, dimensions: [{ id: 'account', field: 'account', labelFields: ['code'] }] } },
        [
          { id: 'income', kind: 'kpi', dataset: 'monthly', measures: ['income'], options: { trend: true, compare: true } },
          { id: 'trend', kind: 'line', dataset: 'monthly', measures: ['income', 'perLine'], width: 8 },
          { id: 'combo', kind: 'combo', dataset: 'monthly', measures: ['income', 'lines'], options: { lines: ['lines'] } },
          { id: 'share', kind: 'donut', dataset: 'byAccount', measures: ['income'] },
          {
            id: 'flow',
            kind: 'waterfall',
            dataset: 'pl',
            options: {
              steps: [
                { label: 'Income', row: 'income' },
                { label: 'Net', total: true },
              ],
            },
          },
          { id: 'statement', kind: 'statement', dataset: 'pl' },
          { id: 'note', kind: 'text', options: { text: 'Posted entries only.' } },
        ],
      ),
    ]);
    expect(codes(referenceIssues(all))).toEqual([]);
    expect(propsIssues(all)).toEqual([]);
  });

  it('refuse wrong paths, measures, buckets and statement parts', () => {
    const all = new Map([
      ...base,
      report(
        {
          pl: {
            ...statement,
            date: 'entry.status',
            filter: [{ field: 'entry.nope', op: 'eq', value: 'x' }],
            sums: { debit: 'debit', words: 'memo' },
            columns: [{ id: 'now', label: 'Now', show: 'balance' }],
            elements: [
              { id: 'a', kind: 'section', label: 'A', by: 'memo.code', labelFields: ['name'] },
              { id: 't1', kind: 'total', label: 'T1', of: [{ row: 't2' }, { row: 'ghost' }] },
              { id: 't2', kind: 'total', label: 'T2', of: [{ row: 't1' }] },
            ],
          },
          g: {
            kind: 'groups',
            object: 't.line',
            dimensions: [
              { id: 'byMemo', field: 'memo', bucket: 'month' },
              { id: 'byHour', field: 'entry.date', bucket: 'hour' },
            ],
            measures: [
              { id: 'words', label: 'Words', op: 'sum', field: 'memo' },
              { id: 'n', label: 'N', op: 'count', field: 'debit' },
              { id: 'x', label: 'X', op: 'avg' },
            ],
            sort: { by: 'ghost', direction: 'desc' },
            other: true,
          },
          r: { kind: 'records', object: 't.nope', fields: ['a'] },
        },
        [],
      ),
    ]);
    expect(codes(referenceIssues(all))).toEqual([
      'BROKEN_REFERENCE: report:t.pnl: dataset "pl": its date "entry.status" is not a date field',
      'BROKEN_REFERENCE: report:t.pnl: dataset "pl", a filter: "nope" is not a field of t.entry',
      'BROKEN_REFERENCE: report:t.pnl: dataset "pl": its sum "words" adds up "memo", which is not a number or money field of t.line',
      'BROKEN_REFERENCE: report:t.pnl: dataset "pl": its value uses "credit", which is not one of its sums',
      'BROKEN_REFERENCE: report:t.pnl: dataset "pl": column "now" shows "balance", which is not one of its sums',
      'BROKEN_REFERENCE: report:t.pnl: dataset "pl", row "a" groups by: "memo" is not a relation of t.line',
      'BROKEN_REFERENCE: report:t.pnl: dataset "pl": row "a" names its lines by "name", which its grouping does not have',
      'BROKEN_REFERENCE: report:t.pnl: dataset "pl": total "t1" adds up "ghost", which is not a row',
      'BROKEN_REFERENCE: report:t.pnl: dataset "pl": total "t1" adds itself up through other totals',
      'BROKEN_REFERENCE: report:t.pnl: dataset "g": dimension "byMemo" buckets "memo", which is not a date',
      'BROKEN_REFERENCE: report:t.pnl: dataset "g": dimension "byHour" groups by hour, which needs a date-time',
      'BROKEN_REFERENCE: report:t.pnl: dataset "g": measure "words" adds up "memo", which is not a number or money field',
      'BROKEN_REFERENCE: report:t.pnl: dataset "g": measure "n" counts records, so it takes no field',
      'BROKEN_REFERENCE: report:t.pnl: dataset "g": measure "x" needs a field of t.line',
      'BROKEN_REFERENCE: report:t.pnl: dataset "g" sorts by "ghost", which is not one of its measures',
      'BROKEN_REFERENCE: report:t.pnl: dataset "g": "other" needs "top"',
      'BROKEN_REFERENCE: report:t.pnl: dataset "r" reports on "t.nope", which does not exist',
    ]);
  });

  it('refuse blocks whose kind does not fit their dataset', () => {
    const total = { kind: 'groups', object: 't.line', measures: [{ id: 'n', label: 'Lines', op: 'count' }] };
    const two = {
      kind: 'groups',
      object: 't.line',
      dimensions: [
        { id: 'account', field: 'account' },
        { id: 'month', field: 'entry.date', bucket: 'month' },
      ],
      measures: [
        { id: 'n', label: 'Lines', op: 'count' },
        { id: 'd', label: 'Debit', op: 'sum', field: 'debit' },
      ],
    };
    const all = new Map([
      ...base,
      report({ total, two, pl: statement }, [
        { id: 'a', kind: 'line', dataset: 'total' },
        { id: 'b', kind: 'gauge', dataset: 'total' },
        { id: 'c', kind: 'heatmap', dataset: 'total' },
        { id: 'd', kind: 'line', dataset: 'two', measures: ['n', 'd'] },
        { id: 'e', kind: 'statement', dataset: 'two' },
        { id: 'f', kind: 'kpi', dataset: 'total', measures: ['ghost'], options: { trend: true } },
        { id: 'g', kind: 'calendar', dataset: 'two' },
        {
          id: 'h',
          kind: 'waterfall',
          dataset: 'pl',
          options: {
            steps: [
              { label: 'X', row: 'nope' },
              { label: 'T', total: true },
            ],
          },
        },
        { id: 'i', kind: 'donut', dataset: 'missing' },
        { id: 'i', kind: 'text' },
      ]),
    ]);
    expect(codes(referenceIssues(all))).toEqual([
      'BROKEN_REFERENCE: report:t.pnl: block "a": a line block needs a groups dataset with a dimension',
      'BROKEN_REFERENCE: report:t.pnl: block "b": a gauge block needs a target',
      'BROKEN_REFERENCE: report:t.pnl: block "c": a heatmap block needs a groups dataset with two dimensions and one measure',
      'BROKEN_REFERENCE: report:t.pnl: block "d": a line block split into series by a second dimension shows one measure',
      'BROKEN_REFERENCE: report:t.pnl: block "e": a statement block shows a statement dataset',
      'BROKEN_REFERENCE: report:t.pnl: block "f" shows "ghost", which is not a measure of "total"',
      'BROKEN_REFERENCE: report:t.pnl: block "f": a kpi block with a trend needs a date dimension',
      'BROKEN_REFERENCE: report:t.pnl: block "g": a calendar block needs one dimension bucketed by day and one measure',
      'BROKEN_REFERENCE: report:t.pnl: block "h": step "X" uses row "nope", which "pl" does not have',
      'BROKEN_REFERENCE: report:t.pnl: block "i" shows dataset "missing", which this report does not have',
      'BROKEN_REFERENCE: report:t.pnl: two blocks are called "i"',
    ]);
  });
});
