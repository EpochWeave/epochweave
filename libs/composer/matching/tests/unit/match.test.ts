import { describe, expect, it } from 'vitest';
import { blueprintSchema, type ExistingObject } from '@ew/composer/blueprint';
import { suggestMatches } from '../../src';

const existing: ExistingObject[] = [
  {
    key: 'crm.customer',
    labelSingular: 'Customer',
    labelPlural: 'Customers',
    fields: [
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'phone', label: 'Phone', type: 'phone' },
    ],
  },
  { key: 'custom.customerVisit', labelSingular: 'Customer visit', labelPlural: 'Customer visits', fields: [] },
];

describe('suggestMatches', () => {
  it('takes an object of the same name for the one there is, also when it only adds a field', () => {
    const bp = blueprintSchema.parse({
      summary: 's',
      objects: [{ name: 'Customer', plural: 'Customers', fields: [{ name: 'Shoe size', type: 'integer' }] }],
    });
    const [m] = suggestMatches(bp, existing);
    expect(m?.suggestion.action).toBe('reuse');
  });

  it('suggests reusing an object with the same name, and creating one that only looks a little alike', () => {
    const bp = blueprintSchema.parse({
      summary: 's',
      objects: [
        {
          name: 'Customer',
          plural: 'Customers',
          fields: [
            { name: 'Phone', type: 'phone' },
            { name: 'Loyalty points', type: 'integer' },
          ],
        },
        { name: 'Visit', plural: 'Visits', fields: [{ name: 'When', type: 'datetime' }] },
        { name: 'Invoice', plural: 'Invoices', fields: [{ name: 'Total', type: 'money' }] },
      ],
    });
    const [customer, visit, invoice] = suggestMatches(bp, existing);
    expect(customer?.suggestion).toEqual({ action: 'reuse', object: 'crm.customer' });
    expect(customer?.candidates[0]).toMatchObject({ object: 'crm.customer', sharedFields: ['Phone'] });
    expect(visit?.suggestion).toEqual({ action: 'create' });
    expect(visit?.candidates[0]?.object).toBe('custom.customerVisit');
    expect(invoice).toMatchObject({ suggestion: { action: 'create' }, reason: 'Nothing like it exists yet', candidates: [] });
  });
});
