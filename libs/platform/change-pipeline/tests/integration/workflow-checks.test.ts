import { beforeAll, describe, expect, it } from 'vitest';
import { createNodeEngine, type Engine } from '@ew/kernel';
import type { ResolvedComponent } from '@ew/platform/layering';
import { workflowIssues } from '../../src/application/workflow-checks';

const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const base = new Map([
  c('object:t.req', 'object', { key: 't.req', labelSingular: 'Req', labelPlural: 'Reqs' }),
  c('field:t.req.title', 'field', { object: 't.req', key: 'title', type: 'text', label: 'Title' }),
  c('field:t.req.amount', 'field', { object: 't.req', key: 'amount', type: 'money', label: 'Amount' }),
  c('field:t.req.owner', 'field', { object: 't.req', key: 'owner', type: 'relation', label: 'Owner' }),
  c('object:t.task', 'object', { key: 't.task', labelSingular: 'Task', labelPlural: 'Tasks' }),
  c('field:t.task.title', 'field', { object: 't.task', key: 'title', type: 'text', label: 'Title' }),
  c('field:t.task.due', 'field', { object: 't.task', key: 'due', type: 'date', label: 'Due' }),
  c('field:t.task.req', 'field', { object: 't.task', key: 'req', type: 'relation', label: 'Request', target: 't.req' }),
  c('field:t.task.cost', 'field', { object: 't.task', key: 'cost', type: 'money', label: 'Cost' }),
]);

let engine: Engine;
beforeAll(async () => {
  engine = await createNodeEngine();
});
const issues = (props: Record<string, unknown>): string[] => {
  const [id, wf] = c('workflow:t.flow', 'workflow', props);
  return workflowIssues(engine, new Map([...base, [id, wf]]), wf).map((i) => `${i.code}: ${i.message.replace('workflow:t.flow: ', '')}`);
};

describe('workflow checks', () => {
  it('types what a recordGroups step gives later steps: group values by name, sums and count', () => {
    expect(
      issues({
        name: 'Cost per request',
        trigger: { type: 'manual', object: 't.req' },
        steps: [
          {
            id: 'costs',
            type: 'recordGroups',
            object: 't.task',
            groupBy: [
              { field: 'req', as: 'req' },
              { field: 'req.title', as: 'requestTitle' },
            ],
            sums: ['cost'],
            filter: [
              { field: 'req.amount', op: 'isNull', value: false },
              { field: 'due', op: 'lte', value: { $formula: 'today' } },
            ],
          },
          {
            id: 'each',
            type: 'iterator',
            over: { $formula: 'costs' },
            steps: [
              {
                id: 'note',
                type: 'recordUpdate',
                object: 't.req',
                record: { $formula: 'item.req' },
                values: {
                  title: { $formula: 'item.requestTitle & ": " & TEXT(item.count) & " tasks"' },
                  amount: { $formula: 'item.cost' },
                },
              },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('refuses a recordGroups step over fields that do not exist or cannot be added up, and names used twice', () => {
    const got = issues({
      name: 'Broken',
      trigger: { type: 'manual', object: 't.req' },
      steps: [
        {
          id: 'g',
          type: 'recordGroups',
          object: 't.task',
          groupBy: [
            { field: 'nope', as: 'a' },
            { field: 'title.x', as: 'b' },
            { field: 'due', as: 'cost' },
          ],
          sums: ['title', 'cost'],
          filter: [{ field: 'req.missing', op: 'eq', value: 'x' }],
        },
        { id: 'use', type: 'fail', message: { $formula: 'TEXT(COUNT(g))' } },
      ],
    });
    expect(got).toEqual(
      expect.arrayContaining([
        'BROKEN_REFERENCE: step g groups by "nope", which does not exist',
        'BROKEN_REFERENCE: step g "title" is not a relation, so "title.x" cannot be read',
        'BROKEN_REFERENCE: step g "title" is not a number or money field',
        'BROKEN_REFERENCE: step g "cost" is used twice; give each value its own name',
        'BROKEN_REFERENCE: step g filters on "req.missing", which does not exist',
      ]),
    );
  });

  it('accepts a workflow whose formulas all type-check in their scope', () => {
    expect(
      issues({
        name: 'Big requests',
        trigger: {
          type: 'recordEvent',
          object: 't.req',
          event: 'created',
          condition: 'record.amount > MONEY(1000, CURRENCY(record.amount))',
        },
        steps: [
          {
            id: 'ok',
            type: 'approval',
            title: 'Approve',
            assignees: { roles: ['approver'], users: [{ $formula: 'record.owner' }] },
            timeout: 'P2D',
            onTimeout: 'continue',
          },
          {
            id: 'decide',
            type: 'branch',
            branches: [
              {
                when: 'ok.decision = "approved"',
                steps: [
                  {
                    id: 'todo',
                    type: 'recordCreate',
                    object: 't.task',
                    values: { title: { $formula: '"Buy " & record.title' }, due: { $formula: 'ADDDAYS(today, 7)' } },
                  },
                ],
              },
            ],
          },
          {
            id: 'open',
            type: 'recordFind',
            object: 't.task',
            filter: [{ field: 'title', op: 'contains', value: { $formula: 'record.title' } }],
          },
          {
            id: 'each',
            type: 'iterator',
            over: { $formula: 'open' },
            steps: [{ id: 'later', type: 'delay', until: { $formula: 'item.due' } }],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('reports wrong types, unknown names, duplicate ids and steps that are not available yet', () => {
    expect(
      issues({
        name: 'Broken',
        trigger: { type: 'recordEvent', object: 't.req', event: 'updated', condition: 'record.amount' },
        steps: [
          { id: 'a', type: 'recordCreate', object: 't.task', values: { title: { $formula: 'record.amount' }, nope: 'x' } },
          { id: 'a', type: 'delay', until: { $formula: 'missing.thing' } },
          { id: 'sms', type: 'sendMessage', to: 'x' },
          { id: 'b', type: 'recordUpdate', object: 't.ghost', record: { $formula: 'record.id' }, values: {} },
        ],
      }),
    ).toEqual([
      'WORKFLOW_FORMULA: trigger.condition must give true or false, but gives "money"',
      'WORKFLOW_FORMULA: step a.title must give "text", but gives "money"',
      'BROKEN_REFERENCE: step a sets "nope", which t.task does not have',
      expect.stringMatching(/^WORKFLOW_INVALID: two steps are called "a"/) as string,
      expect.stringMatching(/^WORKFLOW_FORMULA: step a\.until: .*missing/) as string,
      'WORKFLOW_INVALID: step sms: "sendMessage" steps are not available yet (WP-22)',
      'BROKEN_REFERENCE: step b refers to object "t.ghost", which does not exist',
    ]);
  });

  it('checks schedules and webhooks, and refuses triggers that are not available yet', () => {
    const wait = [{ id: 'w', type: 'delay', for: 'PT1H' }];
    // scheduledAt is in scope for schedules.
    expect(
      issues({
        name: 'Nightly',
        trigger: { type: 'schedule', cron: '0 2 * * *', timeZone: 'Africa/Nairobi' },
        steps: [{ id: 'gate', type: 'branch', branches: [{ when: 'scheduledAt <> ""', steps: wait }] }],
      }),
    ).toEqual([]);
    expect(issues({ name: 'Bad', trigger: { type: 'schedule', cron: '* * * * * *', timeZone: 'Mars/Base' }, steps: wait })).toEqual([
      'WORKFLOW_INVALID: the schedule needs five cron fields: minute hour day month weekday',
      'WORKFLOW_INVALID: "Mars/Base" is not a time zone',
    ]);
    expect(issues({ name: 'Bad', trigger: { type: 'schedule', cron: '61 25 * * *' }, steps: wait })[0]).toMatch(/is not valid cron/);
    expect(
      issues({
        name: 'Hook',
        trigger: { type: 'webhook', path: 'orders', fields: { ref: 'text', total: 'number' } },
        steps: [
          { id: 'mk', type: 'recordCreate', object: 't.task', values: { title: { $formula: 'payload.ref & " " & TEXT(payload.total)' } } },
        ],
      }),
    ).toEqual([]);
    expect(issues({ name: 'Event', trigger: { type: 'moduleEvent', event: 'xx.happened@1' }, steps: wait })).toEqual([
      'BROKEN_REFERENCE: the trigger listens to "xx.happened@1", which no installed module publishes',
    ]);
  });

  it('types module event payloads, and lets only the declaring module publish', () => {
    const events = [
      { module: 'shop', type: 'shop.sold', name: 'sold', version: 1, payload: { ref: 'text' as const, total: 'money' as const } },
    ];
    const check = (props: Record<string, unknown>, definedBy = 'tenant'): string[] => {
      const [id, wf] = c('workflow:t.flow', 'workflow', props);
      const mine = { ...wf, definedBy };
      return workflowIssues(engine, new Map([...base, [id, mine]]), mine, events).map(
        (i) => `${i.code}: ${i.message.replace('workflow:t.flow: ', '')}`,
      );
    };
    const listen = {
      name: 'Listen',
      trigger: { type: 'moduleEvent', event: 'shop.sold@1', condition: 'AMOUNT(event.total) > 10' },
      steps: [{ id: 'mk', type: 'recordCreate', object: 't.task', values: { title: { $formula: 'event.ref' } } }],
    };
    expect(check(listen)).toEqual([]);
    const publish = {
      name: 'Publish',
      trigger: { type: 'manual' },
      steps: [{ id: 'p', type: 'publishEvent', event: 'shop.sold@1', payload: { ref: 'A', total: { $formula: '"no"' }, extra: 1 } }],
    };
    expect(check(publish)).toEqual(['WORKFLOW_INVALID: step p publishes "shop.sold@1": only workflows of shop may publish its events']);
    expect(check(publish, 'module:shop')).toEqual([
      'WORKFLOW_INVALID: step p.payload.extra is not a field of shop.sold@1',
      'WORKFLOW_FORMULA: step p.payload.total must give money, but gives "text"',
    ]);
  });

  it('types what a formula reads through a link, in a trigger, a step and a repeat', () => {
    const note = (formula: string, extra: Record<string, unknown> = {}) => ({
      name: 'Links',
      trigger: { type: 'recordEvent', object: 't.task', event: 'created', ...extra },
      steps: [
        { id: 'found', type: 'recordFind', object: 't.task' },
        {
          id: 'each',
          type: 'iterator',
          over: { $formula: 'found' },
          steps: [{ id: 'made', type: 'recordCreate', object: 't.task', values: { title: { $formula: formula } } }],
        },
      ],
    });
    expect(issues(note('item.req.title', { condition: 'AMOUNT(record.req.amount) > 10' }))).toEqual([]);
    // The link itself is still the id of the record.
    expect(issues(note('record.req & " " & record.req.title'))).toEqual([]);
    expect(issues(note('record.req.amount'))).toEqual([expect.stringContaining('must give "text", but gives "money"')]);
    expect(issues(note('record.req.colour'))).toEqual([expect.stringContaining('has no field "colour"')]);
    expect(issues(note('found.req.title'))).toEqual([expect.stringContaining('WORKFLOW_FORMULA')]);
  });

  it('offers a workflow only while there are none of an object that exists', () => {
    const steps = [{ id: 'wait', type: 'delay', for: 'PT1H' }];
    expect(issues({ name: 'Start', trigger: { type: 'manual', whileNone: 't.req' }, steps })).toEqual([]);
    expect(issues({ name: 'Start', trigger: { type: 'manual', whileNone: 't.gone' }, steps })).toEqual([
      expect.stringContaining('BROKEN_REFERENCE'),
    ]);
  });
});
