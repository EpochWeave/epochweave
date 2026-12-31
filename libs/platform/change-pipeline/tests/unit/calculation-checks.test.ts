import { describe, expect, it } from 'vitest';
import { calculationModel, type Calculation, type FieldProps } from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
import { circleIssues, objectsToRecalculate } from '../../src/domain/calculation-checks';

const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const FIELDS: readonly FieldProps[] = [
  { object: 't.customer', key: 'balance', type: 'money', label: 'Balance' },
  { object: 't.customer', key: 'credit', type: 'money', label: 'Credit' },
  { object: 't.order', key: 'customer', type: 'relation', target: 't.customer', label: 'Customer' },
  { object: 't.order', key: 'total', type: 'money', label: 'Total' },
  { object: 't.order', key: 'net', type: 'money', label: 'Net' },
];
const base = [
  c('object:t.customer', 'object', { key: 't.customer', labelSingular: 'Customer', labelPlural: 'Customers' }),
  c('object:t.order', 'object', { key: 't.order', labelSingular: 'Order', labelPlural: 'Orders' }),
  ...FIELDS.map((f) => c(`field:${f.object}.${f.key}`, 'field', { ...f })),
];
const calculated = (object: string, field: string, formula: string, more: Partial<Calculation> = {}): [string, ResolvedComponent] =>
  c(`model:${object}.${field}`, 'model', {
    ...calculationModel({ field, formula, sums: {}, empty: 'zero', round: false, ...more }, object, field, (o) =>
      FIELDS.filter((f) => f.object === o),
    ),
  });
const ordered = { sums: { ordered: { measure: 'sum', object: 't.order', via: 'customer', field: 'total' } } } as const;
const messages = (...models: [string, ResolvedComponent][]): string[] => circleIssues(new Map([...base, ...models])).map((i) => i.message);

describe('circles', () => {
  it('lets calculations build on each other', () => {
    expect(
      messages(
        calculated('t.order', 'total', 'net * 1.16'),
        calculated('t.customer', 'balance', 'ordered', ordered),
        calculated('t.customer', 'credit', 'balance * 2'),
      ),
    ).toEqual([]);
  });

  it('names the fields of a circle in one record', () => {
    expect(messages(calculated('t.order', 'total', 'net * 1.16'), calculated('t.order', 'net', 'total / 1.16'))).toEqual([
      'This goes round in a circle: Total needs Net needs Total',
    ]);
  });

  it('finds a circle that goes through linked records', () => {
    const lookup = c('model:t.order.total', 'model', {
      name: 'Total',
      object: 't.order',
      purpose: 'calculation',
      on: 'save',
      outputs: ['total'],
      elements: [
        { id: 'owed', kind: 'input', name: 'owed', type: 'money' },
        { id: 'total', kind: 'value', name: 'total', formula: 'owed' },
      ],
      aggregates: { owed: { measure: 'sum', object: 't.customer', field: 'balance', where: [] } },
    });
    expect(messages(lookup, calculated('t.customer', 'balance', 'ordered', ordered))).toEqual([
      'This goes round in a circle: Total needs Balance of Customers needs Total',
    ]);
  });

  it('does not follow a calculation that is turned off', () => {
    const [id, off] = calculated('t.order', 'total', 'total * 2');
    expect(messages([id, { ...off, props: { ...off.props, enabled: false } }])).toEqual([]);
  });
});

describe('what must be worked out again', () => {
  const one = calculated('t.order', 'total', 'net * 1.16');
  const other = calculated('t.order', 'total', 'net * 1.1');
  const map = (...models: [string, ResolvedComponent][]) => new Map([...base, ...models]);

  it('is the object of a calculation that is new or different', () => {
    expect(objectsToRecalculate(map(), map(one))).toEqual(['t.order']);
    expect(objectsToRecalculate(map(one), map(other))).toEqual(['t.order']);
  });

  it('names the object of a field that starts being copied, or is copied from elsewhere', () => {
    const copied = (from?: string) =>
      map(c('field:t.order.net', 'field', { ...FIELDS.find((f) => f.key === 'net'), ...(from !== undefined ? { fillFrom: from } : {}) }));
    expect(objectsToRecalculate(map(), copied('customer.credit'))).toEqual(['t.order']);
    expect(objectsToRecalculate(copied('customer.credit'), copied('customer.balance'))).toEqual(['t.order']);
    expect(objectsToRecalculate(copied('customer.credit'), copied('customer.credit'))).toEqual([]);
    expect(objectsToRecalculate(copied('customer.credit'), copied())).toEqual([]);
  });

  it('is nothing when a calculation stays or goes', () => {
    expect(objectsToRecalculate(map(one), map(one))).toEqual([]);
    expect(objectsToRecalculate(map(one), map())).toEqual([]);
  });
});
