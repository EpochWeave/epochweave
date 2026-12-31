import { describe, expect, it } from 'vitest';
import { blueprintSchema, compileBlueprint } from '@ew/composer/blueprint';
import { scenarioSchema } from '@ew/shared/contracts';
import { compileScenarios, generatedScenarios } from '../../src';

const bp = blueprintSchema.parse({
  summary: 'Leases',
  objects: [
    {
      name: 'Lease',
      plural: 'Leases',
      fields: [
        { name: 'Unit', type: 'text', required: true },
        { name: 'Rent', type: 'money', currency: 'KES', required: true },
        { name: 'Tenant', type: 'relation', linksTo: 'Tenant', required: true },
        { name: 'Area', type: 'select', options: ['Kilimani', 'Ngong Road'] },
      ],
      statusFlow: {
        name: 'Stages',
        start: 'Draft',
        states: [{ name: 'Draft' }, { name: 'Signed' }, { name: 'Ended', final: true }],
        moves: [
          { name: 'Sign', from: 'Draft', to: 'Signed' },
          { name: 'End', from: 'Signed', to: 'Ended' },
        ],
      },
    },
    { name: 'Tenant', plural: 'Tenants', fields: [{ name: 'Full name', type: 'text', required: true }] },
  ],
  scenarios: [
    {
      name: 'A lease is signed and ended',
      steps: [
        { do: 'create', object: 'Tenant', as: 'amani', values: { 'Full name': 'Amani' } },
        { do: 'create', object: 'Lease', as: 'lease', values: { Unit: '4B', Rent: '85,000 KES', Tenant: 'amani', Area: 'Ngong Road' } },
        { do: 'check', record: 'lease', field: 'Status', equals: 'Draft' },
        { do: 'cannotMove', record: 'lease', move: 'End' },
        { do: 'move', record: 'lease', move: 'Sign' },
        { do: 'check', record: 'lease', field: 'Rent', equals: 85000 },
        { do: 'check', record: 'ghost', field: 'Unit', equals: 'x' },
      ],
    },
  ],
});
const compiled = compileBlueprint(bp, []);

describe('scenario generation', () => {
  it('translates the blueprint’s examples into keyed steps and reports what does not match', () => {
    const { scenarios, problems } = compileScenarios(bp, compiled);
    expect(problems).toEqual(['Scenario "A lease is signed and ended", step 7: "ghost" was not created earlier in the scenario']);
    const [s] = scenarios;
    expect(scenarioSchema.safeParse(s).success).toBe(true);
    expect(s?.steps.slice(1, 4)).toEqual([
      {
        do: 'create',
        object: 'custom.lease',
        as: 'lease',
        values: { unit: '4B', rent: { amount: '85000', currency: 'KES' }, tenant: { $ref: 'amani' }, area: 'ngongRoad' },
      },
      { do: 'expect', record: 'lease', field: 'status', equals: 'draft' },
      { do: 'expectRefused', step: { do: 'transition', record: 'lease', event: 'end', field: 'status' } },
    ]);
  });

  it('generates required-field and flow-path tests, creating required related records first', () => {
    const generated = generatedScenarios(compiled);
    expect(generated.map((s) => s.name)).toEqual([
      'A lease can be created with its required fields',
      'A lease needs unit',
      'A lease needs rent',
      'A lease needs tenant',
      'A lease can reach "Signed"',
      'A lease can reach "Ended"',
      'A tenant can be created with its required fields',
      'A tenant needs full name',
    ]);
    for (const s of generated) expect(scenarioSchema.safeParse(s).success).toBe(true);
    const ended = generated.find((s) => s.name.endsWith('"Ended"'));
    expect(ended?.steps.map((x) => x.do)).toEqual(['create', 'create', 'transition', 'transition', 'expect']);
    expect(ended?.steps[0]).toMatchObject({ object: 'custom.tenant', values: { fullName: 'Example' } });
  });

  it('fills the required fields of an object it builds on, so linked records can be created', () => {
    const contacts = {
      key: 'accounting.contact',
      labelSingular: 'Contact',
      labelPlural: 'Contacts',
      fields: [
        { key: 'name', label: 'Name', type: 'text', required: true },
        { key: 'phone', label: 'Phone', type: 'phone' },
      ],
    };
    const deliveries = blueprintSchema.parse({
      summary: 'Deliveries',
      objects: [
        { name: 'Contact', plural: 'Contacts', fields: [{ name: 'Name', type: 'text', required: true }] },
        { name: 'Delivery', plural: 'Deliveries', fields: [{ name: 'Customer', type: 'relation', linksTo: 'Contact', required: true }] },
      ],
    });
    const c = compileBlueprint(deliveries, [contacts], {
      Contact: { action: 'reuse', object: 'accounting.contact' },
      Delivery: { action: 'create' },
    });
    const first = generatedScenarios(c).find((s) => s.name === 'A delivery can be created with its required fields');
    expect(first?.steps[0]).toMatchObject({ do: 'create', object: 'accounting.contact', values: { name: 'Example' } });
  });

  it('creates linked records that need links of their own first, and skips cycles of required links', () => {
    const chain = compileBlueprint(
      blueprintSchema.parse({
        summary: 'Rentals',
        objects: [
          {
            name: 'Lease',
            plural: 'Leases',
            fields: [
              { name: 'Unit', type: 'relation', linksTo: 'Unit', required: true },
              { name: 'Tenant', type: 'relation', linksTo: 'Tenant', required: true },
            ],
          },
          {
            name: 'Unit',
            plural: 'Units',
            fields: [
              { name: 'Number', type: 'text', required: true },
              { name: 'Property', type: 'relation', linksTo: 'Property', required: true },
            ],
          },
          { name: 'Property', plural: 'Properties', fields: [{ name: 'Name', type: 'text', required: true }] },
          { name: 'Tenant', plural: 'Tenants', fields: [{ name: 'Name', type: 'text', required: true }] },
          { name: 'Assignment', plural: 'Assignments', fields: [{ name: 'Name', type: 'text', required: true }] },
          { name: 'Egg', plural: 'Eggs', fields: [{ name: 'Hen', type: 'relation', linksTo: 'Hen', required: true }] },
          { name: 'Hen', plural: 'Hens', fields: [{ name: 'Egg', type: 'relation', linksTo: 'Egg', required: true }] },
        ],
      }),
      [],
    );
    const generated = generatedScenarios(chain);
    for (const s of generated) expect(scenarioSchema.safeParse(s).success).toBe(true);
    const lease = generated.find((s) => s.name === 'A lease can be created with its required fields');
    expect(lease?.steps).toEqual([
      { do: 'create', object: 'custom.property', as: 'linked1', values: { name: 'Example' } },
      { do: 'create', object: 'custom.unit', as: 'linked2', values: { number: 'Example', property: { $ref: 'linked1' } } },
      { do: 'create', object: 'custom.tenant', as: 'linked3', values: { name: 'Example' } },
      {
        do: 'create',
        object: 'custom.lease',
        as: 'record',
        values: { unit: { $ref: 'linked2' }, tenant: { $ref: 'linked3' } },
      },
    ]);
    // Without the unit, nothing is created for it.
    const noUnit = generated.find((s) => s.name === 'A lease needs unit');
    expect(noUnit?.steps.map((x) => (x.do === 'create' ? x.object : x.do))).toEqual(['custom.tenant', 'expectRefused']);
    expect(generated.map((s) => s.name)).toContain('An assignment needs name');
    // Eggs need hens and hens need eggs: no record of either could be created first.
    expect(generated.some((s) => /egg|hen/.test(s.name))).toBe(false);
  });

  it('reads dates and times as people write them, and reports what is not one', () => {
    const visits = blueprintSchema.parse({
      summary: 'Visits',
      objects: [{ name: 'Visit', plural: 'Visits', fields: [{ name: 'Starts', type: 'datetime' }] }],
      scenarios: [
        {
          name: 'Times',
          steps: [
            { do: 'create', object: 'Visit', as: 'v1', values: { Starts: '2027-03-01 09:00' } },
            { do: 'check', record: 'v1', field: 'Starts', equals: '2027-03-01T09:00' },
            { do: 'update', record: 'v1', values: { Starts: '2027-03-01T12:30:00+0300' } },
            { do: 'update', record: 'v1', values: { Starts: 'next Tuesday' } },
          ],
        },
      ],
    });
    const { scenarios, problems } = compileScenarios(visits, compileBlueprint(visits, []));
    expect(scenarios[0]?.steps).toMatchObject([
      { do: 'create', values: { starts: '2027-03-01T09:00:00.000Z' } },
      { do: 'expect', equals: '2027-03-01T09:00:00.000Z' },
      { do: 'update', values: { starts: '2027-03-01T09:30:00.000Z' } },
      { do: 'update', values: { starts: 'next Tuesday' } },
    ]);
    expect(problems).toEqual(['Scenario "Times", step 4: "next Tuesday" is not a date and time, such as 2027-03-01T09:00:00Z']);
  });

  it("takes the blueprint's one currency for bare amounts, and the flow's name for the status", () => {
    const shop = blueprintSchema.parse({
      summary: 'Repairs',
      objects: [
        {
          name: 'Repair',
          plural: 'Repairs',
          fields: [
            { name: 'Item', type: 'text', required: true },
            { name: 'Price', type: 'money' },
            { name: 'Deposit', type: 'money', currency: 'KES' },
          ],
          statusFlow: {
            name: 'Repair stages',
            start: 'Booked',
            states: [{ name: 'Booked' }, { name: 'Done', final: true }],
            moves: [{ name: 'Finish', from: 'Booked', to: 'Done' }],
          },
        },
      ],
      scenarios: [
        {
          name: 'A repair',
          steps: [
            { do: 'create', object: 'Repair', as: 'r1', values: { Item: 'Bike', Price: 2500 } },
            { do: 'check', record: 'r1', field: 'Repair stages', equals: 'Booked' },
            { do: 'move', record: 'r1', move: 'Finish' },
            { do: 'check', record: 'r1', field: 'Repair status', equals: 'Done' },
            { do: 'check', record: 'r1', field: 'Price', equals: '2,500' },
            { do: 'check', record: 'r1', field: 'Hali ya matengenezo', equals: 'Done' },
            { do: 'check', record: 'r1', field: 'Colour', equals: 'Red' },
          ],
        },
      ],
    });
    const { scenarios, problems } = compileScenarios(shop, compileBlueprint(shop, []));
    // An unknown field that expects a state is the status; one that does not is still reported.
    expect(problems).toEqual(['Scenario "A repair", step 7: Repair has no field "Colour"']);
    expect(scenarios[0]?.steps).toMatchObject([
      { do: 'create', values: { price: { amount: '2500', currency: 'KES' } } },
      { do: 'expect', field: 'status', equals: 'booked' },
      { do: 'transition' },
      { do: 'expect', field: 'status', equals: 'done' },
      { do: 'expect', field: 'price', equals: { amount: '2500', currency: 'KES' } },
      { do: 'expect', field: 'status', equals: 'done' },
    ]);
  });

  it('gives guarded moves values that pass their rules, and skips what simple values cannot pass', () => {
    const repairs = blueprintSchema.parse({
      summary: 'Repairs',
      objects: [
        {
          name: 'Repair',
          plural: 'Repairs',
          fields: [
            { name: 'Item', type: 'text', required: true },
            { name: 'Total', type: 'money', currency: 'KES' },
            { name: 'Paid', type: 'money', currency: 'KES' },
            { name: 'Customer', type: 'relation', linksTo: 'Customer' },
          ],
          statusFlow: {
            name: 'Stages',
            start: 'Booked',
            states: [{ name: 'Booked' }, { name: 'Ready' }, { name: 'Collected', final: true }],
            moves: [
              { name: 'Finish', from: 'Booked', to: 'Ready' },
              { name: 'Collect', from: 'Ready', to: 'Collected' },
            ],
          },
          rules: [
            { name: 'Paid no more than total', conditions: [{ field: 'Paid', is: 'lessOrEqual', otherField: 'Total' }], message: 'm' },
            { name: 'Has a customer', move: 'Finish', conditions: [{ field: 'Customer', is: 'filled' }], message: 'm' },
            {
              name: 'Paid in full',
              move: 'Collect',
              conditions: [{ field: 'Paid', is: 'greaterOrEqual', otherField: 'Total' }],
              message: 'm',
            },
          ],
        },
        { name: 'Customer', plural: 'Customers', fields: [{ name: 'Name', type: 'text', required: true }] },
      ],
    });
    const generated = generatedScenarios(compileBlueprint(repairs, []));
    const names = generated.map((x) => x.name);
    expect(names).toContain('A repair can be created with its required fields');
    expect(names).toContain('A repair can reach "Ready"');
    expect(names).toContain('A repair can reach "Collected"');
    // Paid at least the total: paid is set to the total before collecting.
    const collected = generated.find((x) => x.name === 'A repair can reach "Collected"');
    expect(collected?.steps.at(-3)).toMatchObject({
      do: 'update',
      values: { paid: { amount: '100', currency: 'KES' }, total: { amount: '100', currency: 'KES' } },
    });
    expect(generated.find((x) => x.name === 'A repair can reach "Ready"')?.steps.map((x) => x.do)).toEqual([
      'create',
      'create',
      'update',
      'transition',
      'expect',
    ]);
    // A save rule no values can pass (a required field that must stay empty): nothing is generated for it.
    const strict = blueprintSchema.parse({
      ...repairs,
      objects: [
        {
          ...repairs.objects[0],
          fields: [
            { name: 'Item', type: 'text', required: true },
            { name: 'Total', type: 'money', currency: 'KES', required: true },
            { name: 'Paid', type: 'money', currency: 'KES', required: true },
          ],
          statusFlow: undefined,
          rules: [{ name: 'Never paid', conditions: [{ field: 'Paid', is: 'empty' }], message: 'm' }],
        },
      ],
    });
    expect(generatedScenarios(compileBlueprint(strict, [])).filter((x) => x.name.startsWith('A repair'))).toEqual([]);
  });

  it('gives money the currency its rule names, so samples compare', () => {
    const fees = blueprintSchema.parse({
      summary: 'Fees',
      objects: [
        {
          name: 'Fee',
          plural: 'Fees',
          fields: [
            { name: 'Label', type: 'text', required: true },
            { name: 'Amount', type: 'money', required: true },
          ],
          rules: [{ name: 'Minimum', conditions: [{ field: 'Amount', is: 'greaterOrEqual', value: '5000 KES' }], message: 'm' }],
        },
      ],
    });
    const created = generatedScenarios(compileBlueprint(fees, [])).find((x) => x.name === 'A fee can be created with its required fields');
    expect(created?.steps).toEqual([
      { do: 'create', object: 'custom.fee', as: 'record', values: { label: 'Example', amount: { amount: '5000', currency: 'KES' } } },
    ]);
  });

  it('asks nothing of people that the system fills in', () => {
    const lines = blueprintSchema.parse({
      summary: 'Sales',
      objects: [
        {
          name: 'Item',
          plural: 'Items',
          fields: [
            { name: 'Name', type: 'text', required: true },
            { name: 'Price', type: 'money', currency: 'KES' },
          ],
        },
        {
          name: 'Sale',
          plural: 'Sales',
          fields: [
            { name: 'Item', type: 'relation', linksTo: 'Item', required: true },
            { name: 'Quantity', type: 'integer', required: true },
            { name: 'Price', type: 'money', currency: 'KES', required: true, copiedFrom: 'Item.Price' },
            { name: 'Amount', type: 'money', currency: 'KES', required: true, calculated: { formula: '[Quantity] * [Price]' } },
          ],
          rules: [{ name: 'Worth something', conditions: [{ field: 'Amount', is: 'greater', value: 0 }], message: 'Sell something' }],
        },
        {
          name: 'Visit',
          plural: 'Visits',
          fields: [
            { name: 'Price', type: 'money', copiedFrom: 'Item.Price', required: true },
            { name: 'Item', type: 'relation', linksTo: 'Item', required: true },
          ],
        },
      ],
      scenarios: [],
    });
    const made = compileBlueprint(lines, []);
    expect(made.problems).toEqual([]);
    const names = generatedScenarios(made).map((s) => s.name);
    // No simple values pass a rule on an amount that is worked out, so nothing is tried on a sale.
    expect(names.filter((n) => n.includes('sale'))).toEqual([]);
    expect(names).toContain('A visit needs item');
    expect(names).not.toContain('A visit needs price');
  });
});
