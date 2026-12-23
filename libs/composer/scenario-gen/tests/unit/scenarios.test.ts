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
});
