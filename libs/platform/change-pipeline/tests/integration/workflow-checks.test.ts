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
          { id: 'mail', type: 'sendEmail', to: 'x' },
          { id: 'b', type: 'recordUpdate', object: 't.ghost', record: { $formula: 'record.id' }, values: {} },
        ],
      }),
    ).toEqual([
      'WORKFLOW_FORMULA: trigger.condition must give true or false, but gives "money"',
      'WORKFLOW_FORMULA: step a.title must give "text", but gives "money"',
      'BROKEN_REFERENCE: step a sets "nope", which t.task does not have',
      expect.stringMatching(/^WORKFLOW_INVALID: two steps are called "a"/) as string,
      expect.stringMatching(/^WORKFLOW_FORMULA: step a\.until: .*missing/) as string,
      'WORKFLOW_INVALID: step mail: "sendEmail" steps are not available yet (WP-32)',
      'BROKEN_REFERENCE: step b refers to object "t.ghost", which does not exist',
    ]);
  });

  it('refuses triggers that are not available yet', () => {
    expect(
      issues({ name: 'Nightly', trigger: { type: 'schedule', cron: '0 2 * * *  ' }, steps: [{ id: 'w', type: 'delay', for: 'PT1H' }] }),
    ).toEqual(['WORKFLOW_INVALID: "schedule" triggers are not available yet (WP-14b)']);
  });
});
