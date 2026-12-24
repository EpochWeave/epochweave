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

  it('compiles rules into a save model and guards on moves, with formulas written by code', () => {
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
            { name: 'Booked on', type: 'date' },
            { name: 'Due on', type: 'date' },
            { name: 'Kind', type: 'select', options: ['Service', 'Warranty'] },
            { name: 'Customer', type: 'relation', linksTo: 'Repair' },
          ],
          statusFlow: {
            name: 'Repair stages',
            start: 'Booked',
            states: [{ name: 'Booked' }, { name: 'Ready' }, { name: 'Collected', final: true }],
            moves: [
              { name: 'Finish', from: 'Booked', to: 'Ready' },
              { name: 'Collect', from: 'Ready', to: 'Collected' },
            ],
          },
          rules: [
            {
              name: 'Due after booking',
              conditions: [{ field: 'Due on', is: 'greaterOrEqual', otherField: 'Booked on' }],
              message: 'Due on cannot be before the booking',
            },
            {
              name: 'Has a customer',
              move: 'Finish',
              conditions: [{ field: 'Customer', is: 'filled' }],
              message: 'Say whose repair it is',
            },
            {
              name: 'Paid before collection',
              move: 'Collect',
              conditions: [
                { field: 'Paid', is: 'greaterOrEqual', otherField: 'Total' },
                { field: 'Kind', is: 'notEqual', value: 'Warranty' },
              ],
              message: 'It is collected once it is paid in full',
            },
          ],
        },
      ],
    });
    const c = compileBlueprint(repairs, []);
    expect(c.problems).toEqual([]);
    expect(changeSetInputSchema.safeParse({ title: c.title, source: 'ai', ops: c.ops }).success).toBe(true);
    const entry = (id: string): Record<string, unknown> | undefined =>
      c.ops.find((o) => o.entry.id === id)?.entry.op === 'define'
        ? (c.ops.find((o) => o.entry.id === id)?.entry as { props: Record<string, unknown> }).props
        : undefined;
    expect(entry('model:custom.repair.saveRules')).toMatchObject({
      object: 'custom.repair',
      purpose: 'validation',
      on: 'save',
      elements: [
        { kind: 'input', name: 'dueOn', type: 'date' },
        { kind: 'input', name: 'bookedOn', type: 'date' },
        {
          kind: 'check',
          formula: '(ISBLANK(dueOn) OR ISBLANK(bookedOn) OR (dueOn >= bookedOn))',
          message: 'Due on cannot be before the booking',
        },
      ],
    });
    // A guard runs only for its own move ("manual"); "transition" would run it on every move.
    expect(entry('model:custom.repair.collectRules')).toMatchObject({ purpose: 'validation', on: 'manual' });
    expect(entry('model:custom.repair.collectRules')?.['elements']).toEqual([
      { id: 'in.paid', kind: 'input', name: 'paid', type: 'money' },
      { id: 'in.total', kind: 'input', name: 'total', type: 'money' },
      { id: 'in.kind', kind: 'input', name: 'kind', type: 'text' },
      {
        id: 'rule3',
        kind: 'check',
        name: 'rule3',
        formula: '(NOT ISBLANK(paid) AND NOT ISBLANK(total) AND (paid >= total)) AND (NOT ISBLANK(kind) AND (kind <> "warranty"))',
        message: 'It is collected once it is paid in full',
      },
    ]);
    const flow = entry('flow:custom.repair.repairStages') as { states: Record<string, { on?: Record<string, { guard?: string }> }> };
    expect(flow.states['booked']?.on?.['finish']?.guard).toBe('model:custom.repair.finishRules');
    expect(flow.states['ready']?.on?.['collect']?.guard).toBe('model:custom.repair.collectRules');
    expect(c.objects[0]?.rules.map((r) => [r.name, r.move])).toEqual([
      ['Due after booking', undefined],
      ['Has a customer', 'finish'],
      ['Paid before collection', 'collect'],
    ]);
  });

  it('reports rules it cannot compile', () => {
    const bad = blueprintSchema.parse({
      summary: 'x',
      objects: [
        {
          name: 'Visit',
          plural: 'Visits',
          fields: [
            { name: 'Notes', type: 'text' },
            { name: 'Fee', type: 'money' },
            { name: 'Tags', type: 'multiSelect', options: ['A'] },
          ],
          rules: [
            { name: 'a', move: 'Close', conditions: [{ field: 'Notes', is: 'filled' }], message: 'm' },
            { name: 'b', conditions: [{ field: 'Missing', is: 'filled' }], message: 'm' },
            { name: 'c', conditions: [{ field: 'Notes', is: 'greater', value: 'x' }], message: 'm' },
            { name: 'd', conditions: [{ field: 'Fee', is: 'greater', otherField: 'Notes' }], message: 'm' },
            { name: 'e', conditions: [{ field: 'Fee', is: 'greater', value: 'lots' }], message: 'm' },
            { name: 'f', conditions: [{ field: 'Tags', is: 'equal', value: 'A' }], message: 'm' },
            { name: 'g', conditions: [{ field: 'Notes', is: 'equal' }], message: 'm' },
            { name: 'h', conditions: [{ field: 'Notes', is: 'equal', value: 'say "hi"' }], message: 'm' },
          ],
        },
      ],
    });
    expect(compileBlueprint(bad, []).problems).toEqual([
      'Visit: rule "a" guards "Close", which is not a move of Visit\'s status flow',
      'Visit: rule "b": Visit has no field "Missing"',
      'Visit: rule "c": "Notes" cannot be ordered (text)',
      'Visit: rule "d": "Fee" and "Notes" are different kinds of value',
      'Visit: rule "e": "lots" is not an amount of money',
      'Visit: rule "f": a rule cannot look at "Tags" (multiSelect)',
      'Visit: rule "g": say what "Notes" is compared with',
      'Visit: rule "h": "say "hi"" has quotes or line breaks, which a rule cannot compare',
    ]);
  });

  it('compiles a rule that applies only when its "when" conditions hold', () => {
    const orders = blueprintSchema.parse({
      summary: 'Orders',
      objects: [
        {
          name: 'Order',
          plural: 'Orders',
          fields: [
            { name: 'Item', type: 'text', required: true },
            { name: 'Payment', type: 'select', options: ['Cash', 'On credit'] },
            { name: 'Credit approved by', type: 'text' },
          ],
          rules: [
            {
              name: 'Credit needs approval',
              when: [{ field: 'Payment', is: 'equal', value: 'On credit' }],
              conditions: [{ field: 'Credit approved by', is: 'filled' }],
              message: 'Say who approved the credit',
            },
          ],
        },
      ],
    });
    const c = compileBlueprint(orders, []);
    expect(c.problems).toEqual([]);
    const model = c.ops.find((o) => o.entry.id === 'model:custom.order.saveRules')?.entry as unknown as {
      props: { elements: { formula?: string }[] };
    };
    expect(model.props.elements.find((e) => e.formula)?.formula).toBe(
      'IF((NOT ISBLANK(payment) AND (payment = "onCredit")), NOT ISBLANK(creditApprovedBy), TRUE)',
    );
    expect(c.objects[0]?.rules[0]?.when).toEqual([{ field: 'payment', is: 'equal', value: 'onCredit' }]);
  });

  it('compares links with links, and keeps the currency a rule names', () => {
    const work = blueprintSchema.parse({
      summary: 'Engagements',
      objects: [
        { name: 'Person', plural: 'People', fields: [{ name: 'Name', type: 'text', required: true }] },
        {
          name: 'Engagement',
          plural: 'Engagements',
          fields: [
            { name: 'Title', type: 'text', required: true },
            { name: 'Preparer', type: 'relation', linksTo: 'Person' },
            { name: 'Reviewer', type: 'relation', linksTo: 'Person' },
            { name: 'Fee', type: 'money' },
          ],
          rules: [
            {
              name: 'Four eyes',
              conditions: [{ field: 'Reviewer', is: 'notEqual', otherField: 'Preparer' }],
              message: 'Someone else reviews',
            },
            { name: 'Minimum fee', conditions: [{ field: 'Fee', is: 'greaterOrEqual', value: '5000 KES' }], message: 'At least 5,000' },
            { name: 'Bad', conditions: [{ field: 'Reviewer', is: 'equal', value: 'Amani' }], message: 'm' },
          ],
        },
      ],
    });
    const c = compileBlueprint(work, []);
    expect(c.problems).toEqual(['Engagement: rule "Bad": "Reviewer" can only be compared with another link field']);
    expect(c.objects[1]?.rules.map((r) => r.conditions)).toEqual([
      [{ field: 'reviewer', is: 'notEqual', otherField: 'preparer' }],
      [{ field: 'fee', is: 'greaterOrEqual', value: 5000, currency: 'KES' }],
    ]);
  });

  it('reads fields and the stage of linked records, and the link itself by id', () => {
    const firm = blueprintSchema.parse({
      summary: 'Firm',
      objects: [
        {
          name: 'Time entry',
          plural: 'Time entries',
          fields: [
            { name: 'Hours', type: 'decimal', required: true },
            { name: 'Matter', type: 'relation', linksTo: 'Matter', required: true },
            { name: 'Partner', type: 'relation', linksTo: 'Person' },
          ],
          rules: [
            {
              name: 'Open matters only',
              conditions: [{ field: 'Matter.Status', is: 'notEqual', value: 'Closed' }],
              message: 'The matter is closed',
            },
            {
              name: 'Within the budget',
              conditions: [{ field: 'Hours', is: 'lessOrEqual', otherField: 'Matter.Hour budget' }],
              message: 'Over budget',
            },
            { name: 'Not the lead', conditions: [{ field: 'Partner', is: 'notEqual', otherField: 'Matter' }], message: 'm' },
            { name: 'Deep', conditions: [{ field: 'Matter.Client', is: 'filled' }], message: 'm' },
          ],
        },
        {
          name: 'Matter',
          plural: 'Matters',
          fields: [
            { name: 'Title', type: 'text', required: true },
            { name: 'Hour budget', type: 'decimal' },
            { name: 'Client', type: 'relation', linksTo: 'Person' },
          ],
          statusFlow: {
            name: 'Matter stages',
            start: 'Open',
            states: [{ name: 'Open' }, { name: 'Closed', final: true }],
            moves: [{ name: 'Close', from: 'Open', to: 'Closed' }],
          },
        },
        { name: 'Person', plural: 'People', fields: [{ name: 'Name', type: 'text', required: true }] },
      ],
    });
    const c = compileBlueprint(firm, []);
    expect(c.problems).toEqual(['Time entry: rule "Not the lead": "Partner" and "Matter" are different kinds of value']);
    const model = c.ops.find((o) => o.entry.id === 'model:custom.timeEntry.saveRules')?.entry as unknown as {
      props: { elements: { name: string; type?: unknown; formula?: string }[] };
    };
    expect(model.props.elements.filter((e) => e.type !== undefined)).toEqual([
      {
        id: 'in.matter',
        kind: 'input',
        name: 'matter',
        type: { record: { id: 'text', status: 'text', hourBudget: 'number', client: 'text' } },
      },
      { id: 'in.hours', kind: 'input', name: 'hours', type: 'number' },
    ]);
    expect(model.props.elements.filter((e) => e.formula).map((e) => e.formula)).toEqual([
      '(ISBLANK(matter.status) OR (matter.status <> "closed"))',
      '(ISBLANK(hours) OR ISBLANK(matter.hourBudget) OR (hours <= matter.hourBudget))',
      'NOT ISBLANK(matter.client)',
    ]);
  });

  it('counts and adds up other records through computed inputs', () => {
    const salon = blueprintSchema.parse({
      summary: 'Salon',
      objects: [
        {
          name: 'Invoice',
          plural: 'Invoices',
          fields: [
            { name: 'Number', type: 'text', required: true },
            { name: 'Total', type: 'money', currency: 'KES' },
          ],
          statusFlow: {
            name: 'Invoice stages',
            start: 'Open',
            states: [{ name: 'Open' }, { name: 'Paid', final: true }],
            moves: [{ name: 'Mark paid', from: 'Open', to: 'Paid' }],
          },
          rules: [
            {
              name: 'Fully paid',
              move: 'Mark paid',
              conditions: [
                {
                  sum: { of: 'Payments', field: 'Amount', where: [{ field: 'Invoice', is: 'equal', thisRecord: true }] },
                  is: 'greaterOrEqual',
                  otherField: 'Total',
                },
              ],
              message: 'Payments do not cover the total',
            },
          ],
        },
        {
          name: 'Payment',
          plural: 'Payments',
          fields: [
            { name: 'Amount', type: 'money', currency: 'KES', required: true },
            { name: 'Invoice', type: 'relation', linksTo: 'Invoice', required: true },
          ],
        },
        {
          name: 'Booking',
          plural: 'Bookings',
          fields: [
            { name: 'Stylist', type: 'text', required: true },
            { name: 'Slot', type: 'datetime', required: true },
          ],
          rules: [
            {
              name: 'No double booking',
              conditions: [
                {
                  count: {
                    of: 'Bookings',
                    where: [
                      { field: 'Stylist', is: 'equal', thisField: 'Stylist' },
                      { field: 'Slot', is: 'equal', thisField: 'Slot' },
                    ],
                  },
                  is: 'equal',
                  value: 0,
                },
              ],
              message: 'The stylist is already booked then',
            },
            { name: 'Bad', conditions: [{ count: { of: 'Rooms', where: [] }, is: 'less', value: 3 }], message: 'm' },
          ],
        },
      ],
    });
    const c = compileBlueprint(salon, []);
    expect(c.problems).toEqual(['Booking: rule "Bad": there is no object "Rooms" to count']);
    const guard = c.ops.find((o) => o.entry.id === 'model:custom.invoice.markPaidRules')?.entry as unknown as {
      props: { aggregates?: unknown; elements: { name: string; type?: unknown; formula?: string }[] };
    };
    expect(guard.props.aggregates).toEqual({
      agg1: { measure: 'sum', object: 'custom.payment', field: 'amount', where: [{ field: 'invoice', op: 'eq', this: 'id' }] },
    });
    expect(guard.props.elements.filter((e) => e.formula).map((e) => e.formula)).toEqual([
      '(NOT ISBLANK(total) AND (NOT ISBLANK(agg1) AND (agg1 >= total)))',
    ]);
    const save = c.ops.find((o) => o.entry.id === 'model:custom.booking.saveRules')?.entry as unknown as {
      props: { aggregates?: unknown; elements: { name: string; type?: unknown; formula?: string }[] };
    };
    expect(save.props.aggregates).toEqual({
      agg1: {
        measure: 'count',
        object: 'custom.booking',
        where: [
          { field: 'stylist', op: 'eq', this: 'stylist' },
          { field: 'slot', op: 'eq', this: 'slot' },
        ],
      },
    });
    expect(c.objects[2]?.rules[0]?.conditions).toEqual([{ field: 'agg1', is: 'equal', value: 0, aggregate: true }]);
  });

  it("reads the record's own stage, in rules and in filters on other records", () => {
    const buses = blueprintSchema.parse({
      summary: 'Buses',
      objects: [
        {
          name: 'Seat booking',
          plural: 'Seat bookings',
          fields: [{ name: 'Seat', type: 'integer', required: true }],
          statusFlow: {
            name: 'Booking stages',
            start: 'Held',
            states: [{ name: 'Held' }, { name: 'Cancelled', final: true }],
            moves: [{ name: 'Cancel', from: 'Held', to: 'Cancelled' }],
          },
          rules: [
            {
              name: 'Seat free',
              when: [{ field: 'Status', is: 'notEqual', value: 'Cancelled' }],
              conditions: [
                {
                  count: {
                    of: 'Seat bookings',
                    where: [
                      { field: 'Seat', is: 'equal', thisField: 'Seat' },
                      { field: 'Status', is: 'notEqual', value: 'Cancelled' },
                    ],
                  },
                  is: 'equal',
                  value: 0,
                },
              ],
              message: 'Taken',
            },
          ],
        },
      ],
    });
    const c = compileBlueprint(buses, []);
    expect(c.problems).toEqual([]);
    const save = c.ops.find((o) => o.entry.id === 'model:custom.seatBooking.saveRules')?.entry as unknown as {
      props: { aggregates?: unknown; elements: { formula?: string }[] };
    };
    expect(save.props.aggregates).toEqual({
      agg1: {
        measure: 'count',
        object: 'custom.seatBooking',
        where: [
          { field: 'seat', op: 'eq', this: 'seat' },
          { field: 'status', op: 'neq', value: 'cancelled' },
        ],
      },
    });
    expect(save.props.elements.find((e) => e.formula)?.formula).toBe(
      'IF((NOT ISBLANK(status) AND (status <> "cancelled")), (ISBLANK(agg1) OR (agg1 = 0)), TRUE)',
    );
  });

  it('reads an empty sum as nothing, an unticked box as false, and filters stages by a list', () => {
    const shop = blueprintSchema.parse({
      summary: 'Shop',
      objects: [
        {
          name: 'Customer',
          plural: 'Customers',
          fields: [
            { name: 'Name', type: 'text', required: true },
            { name: 'Credit limit', type: 'decimal' },
          ],
          rules: [
            {
              name: 'Within credit',
              conditions: [
                {
                  sum: {
                    of: 'Orders',
                    field: 'Amount',
                    where: [
                      { field: 'Customer', is: 'equal', thisRecord: true },
                      { field: 'Status', is: 'oneOf', value: ['Open', 'Shipped'] },
                      { field: 'Paid', is: 'equal', value: false },
                    ],
                  },
                  is: 'lessOrEqual',
                  otherField: 'Credit limit',
                },
              ],
              message: 'Over the limit',
            },
            {
              name: 'Something ordered',
              conditions: [{ sum: { of: 'Orders', field: 'Amount', where: [] }, is: 'greater', value: 0 }],
              message: 'm',
            },
          ],
        },
        {
          name: 'Order',
          plural: 'Orders',
          fields: [
            { name: 'Amount', type: 'decimal', required: true },
            { name: 'Paid', type: 'boolean' },
            { name: 'Customer', type: 'relation', linksTo: 'Customer' },
          ],
          statusFlow: {
            name: 'Order stages',
            start: 'Open',
            states: [{ name: 'Open' }, { name: 'Shipped' }, { name: 'Closed', final: true }],
            moves: [
              { name: 'Ship', from: 'Open', to: 'Shipped' },
              { name: 'Close', from: 'Shipped', to: 'Closed' },
            ],
          },
        },
      ],
    });
    const c = compileBlueprint(shop, []);
    expect(c.problems).toEqual([]);
    const save = c.ops.find((o) => o.entry.id === 'model:custom.customer.saveRules')?.entry as unknown as {
      props: { aggregates?: Record<string, { where: unknown[] }>; elements: { formula?: string }[] };
    };
    expect(save.props.aggregates?.['agg1']?.where).toEqual([
      { field: 'customer', op: 'eq', this: 'id' },
      { field: 'status', op: 'in', value: ['open', 'shipped'] },
      { field: 'paid', op: 'neq', value: true },
    ]);
    expect(save.props.elements.filter((e) => e.formula).map((e) => e.formula)).toEqual([
      '(ISBLANK(creditLimit) OR (ISBLANK(agg1) OR (agg1 <= creditLimit)))',
      '(NOT ISBLANK(agg2) AND (agg2 > 0))',
    ]);
  });

  it('follows two links: a link of the linked record, and fields of the record it links to', () => {
    const chama = blueprintSchema.parse({
      summary: 'Chama',
      objects: [
        {
          name: 'Member',
          plural: 'Members',
          fields: [
            { name: 'Name', type: 'text', required: true },
            { name: 'Suspended', type: 'boolean' },
          ],
        },
        {
          name: 'Loan',
          plural: 'Loans',
          fields: [
            { name: 'Amount', type: 'money', currency: 'KES', required: true },
            { name: 'Member', type: 'relation', linksTo: 'Member', required: true },
          ],
        },
        {
          name: 'Loan approval',
          plural: 'Loan approvals',
          fields: [
            { name: 'Loan', type: 'relation', linksTo: 'Loan', required: true },
            { name: 'Approver', type: 'relation', linksTo: 'Member', required: true },
          ],
          rules: [
            {
              name: 'Not your own loan',
              conditions: [{ field: 'Approver', is: 'notEqual', otherField: 'Loan.Member' }],
              message: 'Someone else approves',
            },
            {
              name: 'Borrower in good standing',
              conditions: [{ field: 'Loan.Member.Suspended', is: 'notEqual', value: true }],
              message: 'Suspended',
            },
            { name: 'Too deep', conditions: [{ field: 'Loan.Member.Name.X', is: 'filled' }], message: 'm' },
            { name: 'Not a link', conditions: [{ field: 'Loan.Amount.X', is: 'filled' }], message: 'm' },
          ],
        },
      ],
    });
    const c = compileBlueprint(chama, []);
    expect(c.problems).toEqual([
      'Loan approval: rule "Too deep": a rule can follow at most two links, not "Loan.Member.Name.X"',
      'Loan approval: rule "Not a link": "Loan.Amount" is not a link, so "Loan.Amount.X" cannot follow it',
    ]);
    const model = c.ops.find((o) => o.entry.id === 'model:custom.loanApproval.saveRules')?.entry as unknown as {
      props: { elements: { type?: unknown; formula?: string }[] };
    };
    expect(model.props.elements.filter((e) => e.type !== undefined).map((e) => e.type)).toEqual([
      'text',
      { record: { id: 'text', member: { record: { id: 'text', suspended: 'bool' } } } },
    ]);
    expect(model.props.elements.filter((e) => e.formula).map((e) => e.formula)).toEqual([
      '(ISBLANK(approver) OR ISBLANK(loan.member.id) OR (approver <> loan.member.id))',
      '(ISBLANK(loan.member.suspended) OR (loan.member.suspended <> TRUE))',
    ]);
  });

  it('compares a date-time with a date by its calendar day', () => {
    const fleet = blueprintSchema.parse({
      summary: 'Fleet',
      objects: [
        {
          name: 'Driver',
          plural: 'Drivers',
          fields: [
            { name: 'Name', type: 'text', required: true },
            { name: 'Licence expiry', type: 'date' },
          ],
        },
        {
          name: 'Trip',
          plural: 'Trips',
          fields: [
            { name: 'Driver', type: 'relation', linksTo: 'Driver', required: true },
            { name: 'Start', type: 'datetime', required: true },
          ],
          rules: [
            {
              name: 'Licence valid',
              conditions: [{ field: 'Driver.Licence expiry', is: 'greaterOrEqual', otherField: 'Start' }],
              message: 'Licence expired',
            },
          ],
        },
      ],
    });
    const c = compileBlueprint(fleet, []);
    expect(c.problems).toEqual([]);
    const model = c.ops.find((o) => o.entry.id === 'model:custom.trip.saveRules')?.entry as unknown as {
      props: { days?: unknown; elements: { name?: string; type?: unknown; formula?: string }[] };
    };
    expect(model.props.days).toEqual({ startDay: 'start' });
    expect(model.props.elements.find((e) => e.name === 'startDay')?.type).toBe('date');
    expect(model.props.elements.find((e) => e.formula)?.formula).toBe(
      '(ISBLANK(driver.licenceExpiry) OR ISBLANK(startDay) OR (driver.licenceExpiry >= startDay))',
    );
  });
});
