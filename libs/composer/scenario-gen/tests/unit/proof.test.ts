import { describe, expect, it } from 'vitest';
import { blueprintSchema, type Blueprint, type BlueprintInput } from '@ew/composer/blueprint';
import { misplaced, stale, unmet, unproven } from '../../src';

const shop = (more: Partial<BlueprintInput> = {}): Blueprint =>
  blueprintSchema.parse({
    summary: 'Stock',
    objects: [
      {
        name: 'Product',
        plural: 'Products',
        fields: [
          { name: 'Name', type: 'text' },
          { name: 'Left', type: 'integer', calculated: { formula: '0 - [Sold]', sums: [{ name: 'Sold', of: 'Sales', field: 'Pieces' }] } },
        ],
        rules: [{ name: 'Not below nothing', conditions: [{ field: 'Left', is: 'greaterOrEqual', value: 0 }], message: 'Not that many' }],
      },
      {
        name: 'Sale',
        plural: 'Sales',
        fields: [
          { name: 'Product', type: 'relation', linksTo: 'Product' },
          { name: 'Pieces', type: 'integer' },
        ],
      },
    ],
    ...more,
  });
const sale = { do: 'cannotCreate' as const, object: 'Sale', as: 'sale1', values: { Pieces: 1 } };

describe('what a blueprint promises', () => {
  it('is not proven by examples that never show it', () => {
    expect(unproven(shop())).toEqual([
      'Product: no example shows the rule "Not below nothing" refusing something ("because" names the rule)',
      'Product: no example checks what "Left" is worked out to',
    ]);
    const steps = [
      { do: 'create' as const, object: 'Product', as: 'cement' },
      { do: 'check' as const, record: 'cement', field: 'left', equals: 0 },
      { ...sale, because: 'Not below nothing' },
    ];
    expect(unproven(shop({ scenarios: [{ name: 'Sold out', steps }] }))).toEqual([]);
  });

  it('names what does each thing that was asked for, or says what is missing', () => {
    const requirements = [
      { need: 'Know what is left', by: ['Product.Left', 'Not below nothing'] },
      { need: 'Print a receipt', by: ['Receipt'] },
      { need: 'Deliver', by: [] },
      { need: 'Send an SMS', missing: 'It needs a connection' },
    ];
    expect(unmet(shop({ requirements }))).toEqual([
      '"Print a receipt" is said to be done by "Receipt", which is not in the blueprint',
      '"Deliver": say what does it ("by"), or what is missing',
    ]);
  });
});

describe('a rule in the wrong place', () => {
  it('compares a record with a total that counts it already', () => {
    const [product, sales] = shop().objects;
    if (!product || !sales) throw new Error('No objects');
    const rule = {
      name: 'Enough',
      conditions: [{ field: 'Pieces', is: 'lessOrEqual' as const, otherField: 'Product.Left' }],
      message: 'No',
    };
    expect(misplaced(shop({ objects: [product, { ...sales, rules: [rule] }] }))).toEqual([
      expect.stringContaining('Sale, rule "Enough": "Product.Left" already counts this sale. Put the rule on Product instead'),
    ]);
    expect(misplaced(shop())).toEqual([]);
  });
});

describe('a copy that goes stale', () => {
  it('is one of the record that this one is part of', () => {
    const [product, sales] = shop().objects;
    if (!product || !sales) throw new Error('No objects');
    const copied = (partOf: boolean): Blueprint =>
      shop({
        objects: [
          product,
          {
            ...sales,
            fields: [
              { name: 'Product', type: 'relation', linksTo: 'Product', partOf },
              { name: 'What was left', type: 'integer', copiedFrom: 'Product.Left' },
            ],
          },
        ],
      });
    expect(stale(copied(true))).toEqual([expect.stringContaining('Use "Product.Left" itself in the formulas, rules and reports of Sale')]);
    expect(stale(copied(false))).toEqual([]);
  });
});
