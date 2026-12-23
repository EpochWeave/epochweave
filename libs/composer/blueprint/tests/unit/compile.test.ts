import { describe, expect, it } from 'vitest';
import { changeSetInputSchema } from '@ew/shared/contracts';
import { blueprintSchema, compileBlueprint, keyOf, type BlueprintInput, type ExistingObject } from '../../src';

const leases: BlueprintInput = {
  summary: 'Property leases with tenants and rent.',
  objects: [
    {
      name: 'Lease',
      plural: 'Leases',
      fields: [
        { name: 'Unit', type: 'text', required: true },
        { name: 'Monthly rent', type: 'money', currency: 'KES' },
        { name: 'Tenant', type: 'relation', linksTo: 'Tenants' },
        { name: 'Area', type: 'select', options: ['Kilimani', 'Ngong Road'] },
      ],
      statusFlow: {
        name: 'Lease stages',
        start: 'Draft',
        states: [{ name: 'Draft' }, { name: 'Signed' }, { name: 'Ended', final: true }],
        moves: [
          { name: 'Mark as signed', from: 'Draft', to: 'Signed' },
          { name: 'End the lease', from: 'Signed', to: 'Ended' },
        ],
      },
    },
    { name: 'Tenant', plural: 'Tenants', fields: [{ name: 'Phone', type: 'phone' }] },
  ],
};

describe('compileBlueprint', () => {
  it('turns a blueprint into a valid change set with keys, a flow and a board', () => {
    const c = compileBlueprint(blueprintSchema.parse(leases), []);
    expect(c.problems).toEqual([]);
    expect(c.title).toBe('Add Leases and Tenants');
    expect(changeSetInputSchema.safeParse({ title: c.title, source: 'ai', ops: c.ops }).success).toBe(true);
    const ids = c.ops.map((o) => o.entry.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'object:custom.lease',
        'field:custom.lease.unit',
        'field:custom.lease.monthlyRent',
        'field:custom.lease.tenant',
        'field:custom.lease.status',
        'flow:custom.lease.leaseStages',
        'view:custom.lease.board',
        'object:custom.tenant',
        // Tenants have no text field, so they get a name.
        'field:custom.tenant.name',
      ]),
    );
    const props = (id: string): Record<string, unknown> => c.ops.find((o) => o.entry.id === id)?.entry.props ?? {};
    expect(props('field:custom.lease.tenant')).toMatchObject({ type: 'relation', target: 'custom.tenant' });
    expect(props('field:custom.lease.area')).toMatchObject({
      options: [
        { id: 'kilimani', label: 'Kilimani' },
        { id: 'ngongRoad', label: 'Ngong Road' },
      ],
    });
    expect(props('object:custom.lease')).toMatchObject({ titleField: 'unit' });
    expect(props('flow:custom.lease.leaseStages')).toMatchObject({
      initial: 'draft',
      states: { draft: { on: { markAsSigned: { target: 'signed', label: 'Mark as signed' } } }, ended: { type: 'final' } },
    });
    expect(c.objects[0]?.moves.map((m) => m.event)).toEqual(['markAsSigned', 'endTheLease']);
  });

  it('adds only missing fields to an object it reuses, and avoids taken keys', () => {
    const existing: ExistingObject[] = [
      {
        key: 'crm.person',
        labelSingular: 'Person',
        labelPlural: 'People',
        fields: [
          { key: 'phone', label: 'Phone', type: 'phone' },
          { key: 'name', label: 'Full name', type: 'text' },
        ],
      },
      { key: 'custom.lease', labelSingular: 'Old lease', labelPlural: 'Old leases', fields: [] },
    ];
    const bp = blueprintSchema.parse({
      ...leases,
      objects: [
        leases.objects[0],
        {
          name: 'Tenant',
          plural: 'Tenants',
          fields: [
            { name: 'Phone', type: 'phone' },
            { name: 'ID number', type: 'text' },
          ],
        },
      ],
    });
    const c = compileBlueprint(bp, existing, { Tenant: { action: 'reuse', object: 'crm.person' } });
    expect(c.problems).toEqual([]);
    const ids = c.ops.map((o) => o.entry.id);
    expect(ids).toContain('object:custom.lease2');
    expect(ids).toContain('field:crm.person.idNumber');
    expect(ids).not.toContain('field:crm.person.phone');
    expect(ids).not.toContain('object:crm.person');
    expect(c.ops.find((o) => o.entry.id === 'field:custom.lease2.tenant')?.entry.props).toMatchObject({ target: 'crm.person' });
    expect(c.title).toBe('Add Leases, extend Tenant');
  });

  it('reports what it cannot compile instead of guessing', () => {
    const bp = blueprintSchema.parse({
      summary: 's',
      objects: [
        {
          name: 'Job',
          plural: 'Jobs',
          fields: [
            { name: 'Client', type: 'relation', linksTo: 'Customers' },
            { name: 'Kind', type: 'select' },
            { name: 'Title', type: 'text' },
            { name: 'title', type: 'text' },
          ],
          statusFlow: {
            name: 'Stages',
            start: 'New',
            states: [{ name: 'Open' }, { name: 'Done', final: true }],
            moves: [{ name: 'Finish', from: 'Open', to: 'Closed' }],
          },
        },
      ],
    });
    expect(compileBlueprint(bp, []).problems).toEqual([
      'Job: "Client" links to "Customers", which is not in the blueprint or the workspace',
      'Job: "Kind" needs choices',
      'Job: there are two fields named "title"',
      'Job: the flow starts in "New", which is not one of its states',
      'Job: move "Finish" goes from "Open" to "Closed", which are not both states',
    ]);
  });

  it('makes readable keys', () => {
    expect(keyOf('Monthly rent (KES)')).toBe('monthlyRentKes');
    expect(keyOf('2nd phone')).toBe('ndPhone');
  });
});
