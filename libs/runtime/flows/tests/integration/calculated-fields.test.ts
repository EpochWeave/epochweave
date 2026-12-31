/**
 * Calculated fields (ADR 0019) on the real logic engine: a line's amount from quantity and price,
 * a document's total from the sum of its lines, and save rules that see the calculated values.
 * The methods are fixture data, as a module would ship them.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@ew/kernel';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { FieldProps } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { RecordRules, sameValue, type LinkedRecords } from '../../src';

const L = 'test.line';
const D = 'test.doc';
const lineFields: FieldProps[] = [
  { object: L, key: 'doc', type: 'relation', label: 'Document', target: D, parent: true },
  { object: L, key: 'qty', type: 'integer', label: 'Quantity' },
  { object: L, key: 'price', type: 'money', label: 'Price' },
  { object: L, key: 'amount', type: 'money', label: 'Amount' },
];
const docFields: FieldProps[] = [
  { object: D, key: 'title', type: 'text', label: 'Title' },
  { object: D, key: 'total', type: 'money', label: 'Total' },
  { object: D, key: 'lines', type: 'integer', label: 'Lines' },
];
const component = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const components = new Map<string, ResolvedComponent>([
  component('model:test.lineAmount', 'model', {
    name: 'Line amount',
    object: L,
    purpose: 'calculation',
    on: 'save',
    elements: [
      { id: 'q', kind: 'input', name: 'qty', type: 'number' },
      { id: 'p', kind: 'input', name: 'price', type: 'money' },
      { id: 'a', kind: 'value', name: 'amount', formula: 'IF(ISBLANK(price) OR ISBLANK(qty), NULL, price * qty)' },
    ],
  }),
  component('model:test.lineRules', 'model', {
    name: 'Line rules',
    object: L,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'a', kind: 'input', name: 'amount', type: 'money' },
      {
        id: 'c',
        kind: 'check',
        name: 'cap',
        formula: 'ISBLANK(amount) OR amount <= MONEY(100000, CURRENCY(amount))',
        message: 'A line is at most 100,000',
      },
    ],
  }),
  component('model:test.docTotal', 'model', {
    name: 'Document total',
    object: D,
    purpose: 'calculation',
    on: 'save',
    aggregates: {
      sumOfLines: { object: L, measure: 'sum', field: 'amount', where: [{ field: 'doc', op: 'eq', this: 'id' }] },
      lineCount: { object: L, measure: 'count', where: [{ field: 'doc', op: 'eq', this: 'id' }] },
    },
    elements: [
      { id: 's', kind: 'input', name: 'sumOfLines', type: 'money' },
      { id: 'n', kind: 'input', name: 'lineCount', type: 'number' },
      { id: 't', kind: 'value', name: 'total', formula: 'sumOfLines' },
      { id: 'l', kind: 'value', name: 'lines', formula: 'lineCount' },
    ],
  }),
]);
const kes = (amount: string) => ({ amount, currency: 'KES' });

let rules: RecordRules;
beforeAll(async () => {
  rules = new RecordRules(components, await createNodeEngine(), new FixedClock(new Date('2026-12-24T08:00:00Z')));
});

/** What a caller loads for a document: the sum of its lines, and how many there are. */
const summed = (sum: unknown, count: number): LinkedRecords =>
  Object.fromEntries(rules.aggregatesFor(D).map(({ name, spec }) => [name, spec.measure === 'sum' ? sum : count]));

describe('calculated fields', () => {
  it('fill the line amount on create, replacing a typed value, exactly', () => {
    expect(rules.prepareCreate(L, lineFields, { qty: 3, price: kes('19.99'), amount: kes('1') })).toMatchObject({
      qty: 3,
      price: kes('19.99'),
      amount: kes('59.97'),
    });
  });

  it('leave the amount empty until both inputs are there', () => {
    expect(rules.prepareCreate(L, lineFields, { qty: 3 })).toMatchObject({ amount: null });
  });

  it('recalculate on update and return only what changes', () => {
    const current = { qty: 2, price: kes('10.00'), amount: kes('20.00') };
    expect(rules.checkUpdate(L, lineFields, current, { qty: 5 })).toEqual({ qty: 5, amount: kes('50') });
    expect(rules.checkUpdate(L, lineFields, current, { amount: kes('999') })).toEqual({});
  });

  it('compare amounts by value', () => {
    expect(sameValue(kes('20.00'), kes('20'))).toBe(true);
    expect(sameValue(kes('20.10'), kes('20.1'))).toBe(true);
    expect(sameValue(kes('20'), { amount: '20', currency: 'USD' })).toBe(false);
    expect(sameValue(kes('200'), kes('20'))).toBe(false);
    expect(sameValue(undefined, null)).toBe(true);
  });

  it('run before the save rules, so the rules see calculated values', () => {
    expect(() => rules.prepareCreate(L, lineFields, { qty: 2, price: kes('60000') })).toThrow('A line is at most 100,000');
  });

  it('total a document from the sums its caller loaded', () => {
    expect(rules.calculatedFields(D, docFields)).toEqual(['total', 'lines']);
    expect(rules.calculate(D, docFields, { title: 'INV-1' }, summed(kes('59.97'), 2))).toEqual({
      title: 'INV-1',
      total: kes('59.97'),
      lines: '2',
    });
    expect(rules.calculate(D, docFields, { title: 'INV-1' }, summed(null, 0))).toEqual({
      title: 'INV-1',
      total: null,
      lines: '0',
    });
  });

  it('report a calculation that gives a fraction for a whole-number field', () => {
    expect(() => rules.calculate(D, docFields, {}, summed(null, 2.5))).toThrow(/not a valid integer/);
  });
});
