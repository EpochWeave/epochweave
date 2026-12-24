import { beforeAll, describe, expect, it } from 'vitest';
import { createNodeEngine, type Engine } from '@ew/kernel';
import type { ResolvedComponent } from '@ew/platform/layering';
import { reportFormulaIssues } from '../../src/application/report-checks';

const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const base = new Map([
  c('object:t.order', 'object', { key: 't.order', labelSingular: 'Order', labelPlural: 'Orders' }),
  c('field:t.order.amount', 'field', { object: 't.order', key: 'amount', type: 'money', label: 'Amount' }),
  c('field:t.order.cost', 'field', { object: 't.order', key: 'cost', type: 'money', label: 'Cost' }),
  c('field:t.order.items', 'field', { object: 't.order', key: 'items', type: 'integer', label: 'Items' }),
]);
let engine: Engine;
beforeAll(async () => {
  engine = await createNodeEngine();
});
const issues = (formulas: Record<string, unknown>[]) => {
  const [, r] = c('report:t.sales', 'report', {
    name: 'Sales',
    period: 'range',
    datasets: {
      s: {
        kind: 'groups',
        object: 't.order',
        measures: [
          { id: 'sales', label: 'Sales', op: 'sum', field: 'amount' },
          { id: 'cost', label: 'Cost', op: 'sum', field: 'cost' },
          { id: 'orders', label: 'Orders', op: 'count' },
          { id: 'items', label: 'Items', op: 'sum', field: 'items' },
        ],
        formulas,
      },
    },
    elements: [],
  });
  return reportFormulaIssues(engine, base, r).map((i) => i.message);
};

describe('report formulas', () => {
  it('type over the measures and earlier formulas, giving numbers or amounts', () => {
    expect(
      issues([
        { id: 'margin', label: 'Margin', formula: 'sales - cost' },
        {
          id: 'marginRate',
          label: 'Margin %',
          formula: 'IF(AMOUNT(sales) = 0, 0, AMOUNT(margin) / AMOUNT(sales) * 100)',
          format: 'percent',
        },
        { id: 'perOrder', label: 'Items per order', formula: 'items / orders' },
      ]),
    ).toEqual([]);
  });

  it('refuse formulas that do not type or give something else', () => {
    const got = issues([
      { id: 'a', label: 'A', formula: 'sales + orders' },
      { id: 'b', label: 'B', formula: 'ghost * 2' },
      { id: 'c', label: 'C', formula: 'orders > 2' },
    ]);
    expect(got).toHaveLength(3);
    expect(got[0]).toMatch(/formula "a"/);
    expect(got[1]).toMatch(/formula "b"/);
    expect(got[2]).toMatch(/formula "c" must give a number or an amount/);
  });
});
