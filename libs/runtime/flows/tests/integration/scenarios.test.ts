/**
 * Scenarios run in memory on real metadata and the real logic engine: the same field checks,
 * flows and validation models as saves, nothing stored.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createNodeEngine, type Engine } from '@ew/kernel';
import type { ResolvedComponent } from '@ew/platform/layering';
import { scenarioSchema, type ScenarioInput } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { ScenarioRunner } from '../../src';

const O = 'test.request';
const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const components = new Map<string, ResolvedComponent>([
  c('object:test.request', 'object', { key: O, labelSingular: 'Request', labelPlural: 'Requests' }),
  c('object:test.supplier', 'object', { key: 'test.supplier', labelSingular: 'Supplier', labelPlural: 'Suppliers' }),
  c('field:test.supplier.name', 'field', { object: 'test.supplier', key: 'name', type: 'text', label: 'Name', required: true }),
  c('field:test.supplier.limit', 'field', { object: 'test.supplier', key: 'limit', type: 'money', label: 'Limit' }),
  c('field:test.request.title', 'field', { object: O, key: 'title', type: 'text', label: 'Title', required: true }),
  c('field:test.request.amount', 'field', { object: O, key: 'amount', type: 'money', label: 'Amount' }),
  c('field:test.request.reason', 'field', { object: O, key: 'reason', type: 'longText', label: 'Reason' }),
  c('field:test.request.supplier', 'field', { object: O, key: 'supplier', type: 'relation', label: 'Supplier', target: 'test.supplier' }),
  c('field:test.request.status', 'field', { object: O, key: 'status', type: 'status', label: 'Status' }),
  c('flow:test.request', 'flow', {
    object: O,
    field: 'status',
    name: 'Request approval',
    initial: 'draft',
    states: {
      draft: { on: { submit: { target: 'submitted', guard: 'model:test.ready' } } },
      submitted: { on: { approve: { target: 'approved' } } },
      approved: { type: 'final' },
    },
  }),
  c('model:test.ready', 'model', {
    name: 'Ready to submit',
    object: O,
    purpose: 'validation',
    on: 'manual',
    elements: [
      { id: 'i1', kind: 'input', name: 'reason', type: 'text' },
      { id: 'c1', kind: 'check', name: 'hasReason', formula: 'NOT ISBLANK(reason)', message: 'Say why you need it' },
    ],
  }),
  // Reads a link: rules must see the linked record's id, not the scenario's name for it.
  c('model:test.supplierKnown', 'model', {
    name: 'Supplier is a record',
    object: O,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'i1', kind: 'input', name: 'supplier', type: 'text' },
      { id: 'c1', kind: 'check', name: 'known', formula: 'ISBLANK(supplier) OR supplier <> ""', message: 'Pick a supplier' },
    ],
  }),
  // Reads the linked supplier's fields.
  c('model:test.withinLimit', 'model', {
    name: 'Within the supplier limit',
    object: O,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'i1', kind: 'input', name: 'supplier', type: { record: { id: 'text', limit: 'money' } } },
      { id: 'i2', kind: 'input', name: 'amount', type: 'money' },
      {
        id: 'c1',
        kind: 'check',
        name: 'within',
        formula: 'ISBLANK(amount) OR ISBLANK(supplier.limit) OR amount <= supplier.limit',
        message: 'Over the supplier limit',
      },
    ],
  }),
  // Counts other records: titles are unique among requests.
  c('model:test.uniqueTitle', 'model', {
    name: 'Unique titles',
    object: O,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'i1', kind: 'input', name: 'sameTitle', type: 'number' },
      { id: 'c1', kind: 'check', name: 'unique', formula: 'sameTitle = 0', message: 'Another request has this title' },
    ],
    aggregates: { sameTitle: { measure: 'count', object: O, where: [{ field: 'title', op: 'eq', this: 'title' }] } },
  }),
  c('model:test.positive', 'model', {
    name: 'Positive amounts',
    object: O,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'i1', kind: 'input', name: 'amount', type: 'money' },
      {
        id: 'c1',
        kind: 'check',
        name: 'positive',
        formula: 'ISBLANK(amount) OR amount > MONEY(0, CURRENCY(amount))',
        message: 'The amount must be positive',
      },
    ],
  }),
]);

let engine: Engine;
beforeAll(async () => {
  engine = await createNodeEngine();
});
const run = (s: ScenarioInput[]) =>
  new ScenarioRunner(components, engine, new FixedClock(new Date('2026-12-23T08:00:00Z'))).run(s.map((x) => scenarioSchema.parse(x)));

describe('scenario runner', () => {
  it('follows a happy path through the flow with guards and links between records', async () => {
    const [r] = await run([
      {
        name: 'A request goes through approval',
        steps: [
          { do: 'create', object: 'test.supplier', as: 'acme', values: { name: 'Acme' } },
          {
            do: 'create',
            object: O,
            as: 'req',
            values: { title: 'Chairs', amount: { amount: '1200', currency: 'KES' }, supplier: { $ref: 'acme' } },
          },
          { do: 'expect', record: 'req', field: 'status', equals: 'draft' },
          { do: 'expectRefused', step: { do: 'transition', record: 'req', event: 'submit' }, because: 'say why' },
          { do: 'update', record: 'req', values: { reason: 'The old ones broke' } },
          { do: 'transition', record: 'req', event: 'submit' },
          { do: 'transition', record: 'req', event: 'approve' },
          { do: 'expect', record: 'req', field: 'status', equals: 'approved' },
          { do: 'expect', record: 'req', field: 'amount', equals: { amount: '1200.00', currency: 'KES' } },
          // A link is expected by naming the record it points to.
          { do: 'expect', record: 'req', field: 'supplier', equals: { $ref: 'acme' } },
        ],
      },
    ]);
    expect(r?.steps.filter((s) => !s.ok)).toEqual([]);
    expect(r?.ok).toBe(true);
    expect(r?.steps[3]?.message).toContain('Say why you need it');
  });

  it('reports the first failing step with the reason, and stops there', async () => {
    const [missing, wrong, notRefused] = await run([
      {
        name: 'Title is required',
        steps: [
          { do: 'create', object: O, as: 'req', values: {} },
          { do: 'transition', record: 'req', event: 'submit' },
        ],
      },
      {
        name: 'Wrong expectation',
        steps: [
          { do: 'create', object: O, as: 'req', values: { title: 'x' } },
          { do: 'expect', record: 'req', field: 'status', equals: 'approved' },
        ],
      },
      {
        name: 'Expected a refusal',
        steps: [{ do: 'expectRefused', step: { do: 'create', object: O, as: 'req', values: { title: 'Fine' } } }],
      },
    ]);
    expect(missing).toMatchObject({ ok: false, steps: [{ index: 0, ok: false }] });
    expect(missing?.steps[0]?.message).toContain('title is required');
    expect(wrong?.steps[1]?.message).toBe('req.status is "draft", expected "approved"');
    expect(notRefused?.steps[0]?.message).toContain('should have been refused');
  });

  it('refuses what the save rules and the flow refuse', async () => {
    const [r] = await run([
      {
        name: 'Rules hold',
        steps: [
          {
            do: 'expectRefused',
            step: { do: 'create', object: O, as: 'neg', values: { title: 'x', amount: { amount: '-5', currency: 'KES' } } },
            because: 'positive',
          },
          {
            do: 'expectRefused',
            step: { do: 'create', object: O, as: 'skip', values: { title: 'x', status: 'approved' } },
            because: 'start as',
          },
          { do: 'create', object: O, as: 'ok', values: { title: 'x' } },
          { do: 'expectRefused', step: { do: 'update', record: 'ok', values: { status: 'approved' } }, because: 'transition' },
          { do: 'expectRefused', step: { do: 'transition', record: 'ok', event: 'approve' }, because: 'not possible' },
          { do: 'expectRefused', step: { do: 'create', object: 'test.nothing', as: 'x', values: {} } },
        ],
      },
    ]);
    expect(r?.steps.filter((s) => !s.ok)).toEqual([]);
  });

  it('gives rules the fields of linked records', async () => {
    const [r] = await run([
      {
        name: 'Limits',
        steps: [
          { do: 'create', object: 'test.supplier', as: 'acme', values: { name: 'Acme', limit: { amount: '1000', currency: 'KES' } } },
          {
            do: 'expectRefused',
            step: {
              do: 'create',
              object: O,
              as: 'big',
              values: { title: 'Desks', amount: { amount: '1200', currency: 'KES' }, supplier: { $ref: 'acme' } },
            },
            because: 'Over the supplier limit',
          },
          {
            do: 'create',
            object: O,
            as: 'small',
            values: { title: 'Chairs', amount: { amount: '900', currency: 'KES' }, supplier: { $ref: 'acme' } },
          },
          {
            do: 'expectRefused',
            step: { do: 'update', record: 'small', values: { amount: { amount: '1500', currency: 'KES' } } },
            because: 'Over the supplier limit',
          },
        ],
      },
    ]);
    expect(r?.steps.filter((x) => !x.ok)).toEqual([]);
  });

  it('gives rules counts of other records, leaving the record itself out', async () => {
    const [r] = await run([
      {
        name: 'Unique titles',
        steps: [
          { do: 'create', object: O, as: 'a', values: { title: 'Desks', amount: { amount: '10', currency: 'KES' } } },
          {
            do: 'expectRefused',
            step: { do: 'create', object: O, as: 'b', values: { title: 'Desks', amount: { amount: '10', currency: 'KES' } } },
            because: 'Another request has this title',
          },
          { do: 'create', object: O, as: 'c', values: { title: 'Chairs', amount: { amount: '10', currency: 'KES' } } },
          // Saving a record again does not count itself.
          { do: 'update', record: 'a', values: { amount: { amount: '20', currency: 'KES' } } },
          {
            do: 'expectRefused',
            step: { do: 'update', record: 'c', values: { title: 'Desks' } },
            because: 'Another request has this title',
          },
        ],
      },
    ]);
    expect(r?.steps.filter((x) => !x.ok)).toEqual([]);
  });
});
