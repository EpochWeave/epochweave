import { describe, expect, it } from 'vitest';
import { calculationModel, namesIn, readCalculation, type Calculation, type FieldProps } from '../src';

const f = (object: string, key: string, type: FieldProps['type']): FieldProps => ({ object, key, type, label: key });
const FIELDS = [
  f('h.order', 'qty', 'integer'),
  f('h.order', 'price', 'money'),
  f('h.order', 'rush', 'boolean'),
  f('h.order', 'status', 'status'),
];
const PAID = [f('h.payment', 'order', 'relation'), f('h.payment', 'amount', 'money'), f('h.payment', 'status', 'status')];
const fieldsOf = (o: string): FieldProps[] => (o === 'h.order' ? FIELDS : PAID);
const base: Calculation = { field: 'total', formula: 'qty * price', sums: {}, empty: 'blank', round: true };

describe('the names a formula uses', () => {
  it('leaves out functions, text and words of the language', () => {
    expect(namesIn('IF(qty > 2 AND NOT rush, "qty ""x"" big" & name, NULL) + ROUND (qty)')).toEqual(['qty', 'rush', 'name']);
  });
});

describe('a calculation as a model', () => {
  it('takes only what the formula uses, and keeps an empty field from failing it', () => {
    const m = calculationModel(base, 'h.order', 'Total', fieldsOf);
    expect(m.elements).toEqual([
      { id: 'qty', kind: 'input', name: 'qty', type: 'number' },
      { id: 'price', kind: 'input', name: 'price', type: 'money' },
      {
        id: 'total',
        kind: 'value',
        name: 'total',
        formula: 'ROUND(qty * price, 0.01)',
        exceptions: [{ when: 'ISBLANK(qty) OR ISBLANK(price)', then: 'NULL' }],
      },
    ]);
    expect(m).toMatchObject({ object: 'h.order', purpose: 'calculation', on: 'save', outputs: ['total'] });
  });

  it('counts empty fields as 0 when asked, and sums over nothing always', () => {
    const paid = {
      measure: 'sum',
      object: 'h.payment',
      via: 'order',
      field: 'amount',
      only: { field: 'status', values: ['done'] },
    } as const;
    const unused = { measure: 'count', object: 'h.payment', via: 'order' } as const;
    const m = calculationModel({ ...base, formula: 'price - paid', sums: { paid, unused }, empty: 'zero' }, 'h.order', 'Due', fieldsOf);
    expect(m.emptyIsZero).toEqual(['paid', 'price']);
    expect(m.aggregates).toEqual({
      paid: {
        measure: 'sum',
        object: 'h.payment',
        field: 'amount',
        where: [
          { field: 'order', op: 'eq', this: 'id' },
          { field: 'status', op: 'in', value: ['done'] },
        ],
      },
    });
  });

  it.each<Calculation>([
    base,
    { ...base, round: false, formula: 'ROUND(price, 0.05)' },
    { ...base, formula: 'IF(ISBLANK(price), NULL, price * 1.16)' },
    { ...base, empty: 'zero', formula: 'price * qty' },
    { ...base, formula: 'n', sums: { n: { measure: 'count', object: 'h.payment', via: 'order' } } },
    {
      ...base,
      formula: 'n',
      sums: { n: { measure: 'sum', object: 'h.payment', via: 'order', field: 'amount', only: { field: 'status', values: ['a', 'b'] } } },
    },
  ])('reads back as it was written: $formula', (c) => {
    expect(readCalculation(calculationModel(c, 'h.order', 'X', fieldsOf))).toEqual(c);
  });

  it('is not read from a model the editor cannot show whole', () => {
    const m = calculationModel(base, 'h.order', 'Total', fieldsOf);
    const more = { id: 'x', kind: 'value', name: 'x', formula: '1' };
    for (const other of [
      { ...m, elements: [...m.elements, more] },
      { ...m, purpose: 'validation' },
      { ...m, elements: m.elements.map((e) => (e.kind === 'value' ? { ...e, exceptions: [{ when: 'qty > 5', then: 'price' }] } : e)) },
      { ...m, days: { a: 'b' } },
      { ...m, outputs: undefined },
    ])
      expect(readCalculation(other)).toBeUndefined();
  });
});
