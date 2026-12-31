import { describe, expect, it } from 'vitest';
import { blueprintSchema, compileBlueprint, type BlueprintInput, type Compiled, type ExistingObject } from '../../src';

const roles = [
  { key: 'owner', label: 'Owner' },
  { key: 'seller', label: 'Seller' },
];
const existing: ExistingObject[] = [
  {
    key: 'crm.person',
    labelSingular: 'Person',
    labelPlural: 'People',
    titleField: 'name',
    fields: [
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'limit', label: 'Limit', type: 'money' },
    ],
  },
];
const job: BlueprintInput['objects'][number] = {
  name: 'Job',
  plural: 'Jobs',
  fields: [
    { name: 'Title', type: 'text' },
    { name: 'For', type: 'relation', linksTo: 'Person' },
    { name: 'Hours', type: 'decimal' },
    { name: 'Rate', type: 'money', currency: 'KES' },
    { name: 'Day', type: 'date' },
    { name: 'Starts', type: 'datetime' },
    { name: 'Kind', type: 'select', options: ['Quick fix', 'Big one'] },
    { name: 'Doer', type: 'person' },
    { name: 'Urgent', type: 'boolean' },
  ],
  statusFlow: {
    name: 'Stages',
    start: 'Open',
    states: [{ name: 'Open' }, { name: 'Done', final: true }],
    moves: [{ name: 'Finish', from: 'Open', to: 'Done' }],
  },
};
const compile = (more: Partial<BlueprintInput>, taken: string[] = []): Compiled =>
  compileBlueprint(blueprintSchema.parse({ summary: 'Jobs', objects: [job], ...more }), existing, {}, { roles, taken: new Set(taken) });
const made = (c: Compiled, type: string): { id: string; props: Record<string, unknown> }[] =>
  c.ops.flatMap(({ entry }) => (entry.op === 'define' && entry.type === type ? [{ id: entry.id, props: entry.props }] : []));
const withField = (field: BlueprintInput['objects'][number]['fields'][number]): Compiled =>
  compile({ objects: [{ ...job, fields: [...job.fields, field] }] });

describe('calculated fields', () => {
  it('become a field nobody has to fill in and the model that works it out', () => {
    const c = withField({
      name: 'Cost',
      type: 'money',
      currency: 'KES',
      required: true,
      calculated: { formula: 'IF([Kind] = "Big one", [Hours] * [Rate], [Rate])' },
    });
    expect(c.problems).toEqual([]);
    expect(made(c, 'field').find((f) => f.id === 'field:custom.job.cost')?.props).not.toHaveProperty('required');
    const [model] = made(c, 'model');
    expect(model?.id).toBe('model:custom.custom_job_cost');
    expect(model?.props).toMatchObject({ purpose: 'calculation', on: 'save', outputs: ['cost'] });
    expect(model?.props['elements']).toContainEqual(
      expect.objectContaining({ id: 'cost', formula: 'ROUND(IF(kind = "bigOne", hours * rate, rate), 0.01)' }),
    );
  });

  it('read the record they are part of, where an empty amount or number can count as 0', () => {
    const task: BlueprintInput['objects'][number] = {
      name: 'Task',
      plural: 'Tasks',
      fields: [
        { name: 'Job', type: 'relation', linksTo: 'Job', partOf: true },
        { name: 'Hours', type: 'decimal' },
        {
          name: 'Cost',
          type: 'money',
          currency: 'KES',
          calculated: { formula: 'IF([Job.Kind] = "Big one", [Hours] * [Job.Rate], 0)', emptyIsZero: true },
        },
      ],
    };
    const c = compile({ objects: [job, task] });
    expect(c.problems).toEqual([]);
    const elements = made(c, 'model').find((m) => m.id === 'model:custom.custom_task_cost')?.props['elements'];
    expect(elements).toContainEqual({ id: 'job', kind: 'input', name: 'job', type: { record: { kind: 'text', rate: 'money' } } });
    expect(elements).toContainEqual(
      expect.objectContaining({
        formula: 'ROUND(IF(job.kind = "bigOne", hours * COALESCE(job.rate, MONEY(0, "KES")), MONEY(0, "KES")), 0.01)',
      }),
    );
  });

  it('say what a formula or a sum names that is not there', () => {
    expect(withField({ name: 'Cost', type: 'money', calculated: { formula: '[Hours] * [Price]' } }).problems).toEqual([
      'Job, Cost: Job has no field "Price"',
    ]);
    expect(withField({ name: 'Cost', type: 'money', calculated: { formula: '[For.Limit]' } }).problems).toEqual([
      'Job, Cost: Job has no field "For.Limit"; a formula reads only the record it is part of (partOf): copy it into a field of its own first',
    ]);
    expect(withField({ name: 'Cost', type: 'money', calculated: { formula: '[Cost] + 1' } }).problems).toEqual([
      'Job, Cost: it cannot be worked out from itself',
    ]);
    expect(
      withField({ name: 'Cost', type: 'money', calculated: { formula: '[X]', sums: [{ name: 'X', of: 'People', field: 'Limit' }] } })
        .problems[0],
    ).toBe('Job, Cost: People have no field that links them to Job');
    expect(withField({ name: 'Mail', type: 'email', calculated: { formula: '[Title]' } }).problems).toEqual([
      'Job, Mail: a field of this kind cannot be calculated (email)',
    ]);
  });

  it('can be left to a linked record: the value is copied and stays', () => {
    const c = withField({ name: 'Agreed limit', type: 'money', copiedFrom: 'For.Limit' });
    expect(c.problems).toEqual([]);
    expect(made(c, 'field').find((f) => f.props['key'] === 'agreedLimit')?.props['fillFrom']).toBe('for.limit');
    expect(withField({ name: 'Agreed limit', type: 'date', copiedFrom: 'For.Limit' }).problems).toEqual([
      'Job, Agreed limit: "For.Limit" is another kind of field',
    ]);
  });
});

describe('a record without a text of its own', () => {
  it('is called what it is about, not what it is part of', () => {
    const c = compile({
      objects: [
        job,
        {
          name: 'Part used',
          plural: 'Parts used',
          fields: [
            { name: 'Job', type: 'relation', linksTo: 'Job', partOf: true },
            { name: 'Owner', type: 'relation', linksTo: 'Person' },
            { name: 'Quantity', type: 'integer' },
          ],
        },
      ],
    });
    expect(c.problems).toEqual([]);
    expect(made(c, 'field').find((f) => f.id === 'field:custom.partUsed.name')?.props).toMatchObject({
      fillFrom: 'owner.name',
      hidden: true,
    });
  });
});

describe('documents and reports', () => {
  it('keep away from the ids the workspace has', () => {
    const c = compile({ documents: [{ name: 'Job card', of: 'Job', to: 'For', stages: ['done'], totals: ['Rate'] }] }, [
      'document:custom.jobJobCard',
    ]);
    expect(c.problems).toEqual([]);
    expect(made(c, 'document')).toEqual([
      {
        id: 'document:custom.jobJobCard2',
        props: {
          name: 'Job card',
          object: 'custom.job',
          stages: ['done'],
          party: { field: 'for', fields: [] },
          totals: [{ field: 'rate' }],
        },
      },
    ]);
  });

  it('are laid out without gaps: figures first, then charts, then tables', () => {
    const part = (title: string, show: 'number' | 'bars' | 'table') => ({
      title,
      of: 'Job',
      show,
      ...(show === 'number' ? {} : { by: 'Kind' }),
    });
    const laid = (...shows: ('number' | 'bars' | 'table')[]): unknown =>
      (
        made(compile({ reports: [{ name: 'R', parts: shows.map((s, i) => part(`${s}${String(i)}`, s)) }] }), 'report')[0]?.props[
          'elements'
        ] as {
          title: string;
          width: number;
        }[]
      ).map((e) => `${e.title} ${String(e.width)}`);
    expect(laid('bars', 'number', 'table', 'bars', 'number', 'bars')).toEqual([
      'number1 6',
      'number4 6',
      'bars0 6',
      'bars3 6',
      'bars5 12',
      'table2 12',
    ]);
    expect(laid('number', 'number', 'number')).toEqual(['number0 4', 'number1 4', 'number2 4']);
    expect(laid('number', 'number', 'number', 'number', 'number')).toEqual([
      'number0 6',
      'number1 6',
      'number2 6',
      'number3 6',
      'number4 12',
    ]);
  });

  it('say what they name that is not there', () => {
    const c = compile({
      documents: [{ name: 'Job card', of: 'Job', stages: ['Paid'], totals: ['Title'], tables: [{ of: 'People', columns: ['Name'] }] }],
      reports: [
        {
          name: 'Work',
          parts: [
            { title: 'By title', of: 'Job', show: 'line', by: 'Title' },
            { title: 'Earned', of: 'Job', show: 'number', measures: [{ is: 'sum', field: 'Title' }] },
            { title: 'All', of: 'Job', show: 'bars' },
            { title: 'Mine', of: 'Job', show: 'list', fields: ['Title'], where: [{ field: 'Doer', is: 'equal', value: 'me' }] },
            { title: 'Visits', of: 'Visit', show: 'number' },
          ],
        },
      ],
    });
    expect(c.problems).toEqual([
      'Document "Job card": Job has no stage "Paid"',
      'Document "Job card": People have no field that links them to Job',
      'Document "Job card": has the total "title", which is not an amount or a number',
      'Report "Work", By title: a line needs a date to go along, and "Title" is not one; use bars',
      'Report "Work", Earned: Job has no number or money field "Title" to add up',
      'Report "Work", All: say what it is split by',
      'Report "Work", Mine: "Doer" cannot be compared with a value (person)',
      'Report "Work", Visits: there is no object "Visit"',
    ]);
  });
});

describe('workflows', () => {
  const flow = (w: Partial<NonNullable<BlueprintInput['workflows']>[number]>) =>
    compile({
      workflows: [
        { name: 'W', when: { event: 'created', object: 'Job' }, steps: [{ do: 'notify', roles: ['Sellers'], title: 'New job' }], ...w },
      ],
    });
  const props = (c: Compiled): Record<string, unknown> => made(c, 'workflow')[0]?.props ?? {};

  it('start on what happens to a record, for the records that fit', () => {
    const c = flow({
      when: { event: 'changed', object: 'Jobs', fields: ['Hours'] },
      only: [
        { field: 'Rate', is: 'greater', value: 500 },
        { field: 'Kind', is: 'oneOf', value: ['Quick fix', 'Big one'] },
        { field: 'Urgent', is: 'equal', value: false },
      ],
      steps: [
        { do: 'approve', roles: ['Owner'], title: 'Is it worth it?' },
        { do: 'update', values: { Title: 'Checked: {Title}', Hours: 2, Rate: '700 KES', Day: 'today', Urgent: true } },
        { do: 'wait', hours: 36 },
        { do: 'move', move: 'Finish' },
        { do: 'notify', person: 'Doer', title: '{Title}', text: 'For {For}, {Kind}' },
      ],
    });
    expect(c.problems).toEqual([]);
    expect(props(c)).toEqual({
      name: 'W',
      enabled: true,
      trigger: {
        type: 'recordEvent',
        object: 'custom.job',
        event: 'updated',
        fields: ['hours'],
        condition:
          '(NOT ISBLANK(record.rate) AND record.rate > MONEY(500, "KES")) AND (NOT ISBLANK(record.kind) AND (record.kind = "quickFix" OR record.kind = "bigOne")) AND (ISBLANK(record.urgent) OR record.urgent <> TRUE)',
      },
      steps: [
        { id: 'approval1', type: 'approval', title: 'Is it worth it?', assignees: { roles: ['owner'] } },
        { id: 'approved2', type: 'onlyIf', when: 'approval1.decision = "approved"' },
        {
          id: 'update3',
          type: 'recordUpdate',
          object: 'custom.job',
          record: { $formula: 'record.id' },
          values: {
            title: { $formula: '"Checked: " & record.title' },
            hours: '2',
            rate: { amount: '700', currency: 'KES' },
            day: { $formula: 'today' },
            urgent: true,
          },
        },
        { id: 'wait4', type: 'delay', for: 'P1DT12H' },
        { id: 'move5', type: 'recordTransition', object: 'custom.job', record: { $formula: 'record.id' }, event: 'finish' },
        {
          id: 'tell6',
          type: 'notify',
          to: { people: [{ $formula: 'record.doer' }] },
          title: { $formula: '"" & record.title' },
          text: {
            $formula:
              '"For " & record.for.name & ", " & IF(COALESCE(record.kind, "") = "quickFix", "Quick fix", IF(COALESCE(record.kind, "") = "bigOne", "Big one", ""))',
          },
        },
      ],
    });
  });

  it('run on a schedule for each record found', () => {
    const c = flow({
      when: { event: 'schedule', object: 'Job', every: 'weekday', at: '07:30' },
      only: [{ field: 'Day', is: 'lessOrEqual', daysFromToday: -1 }],
      steps: [{ do: 'notify', roles: ['seller'], title: '{Title} is late' }],
    });
    expect(c.problems).toEqual([]);
    expect(props(c)).toMatchObject({
      trigger: { type: 'schedule', cron: '30 7 * * 1-5' },
      steps: [
        {
          type: 'recordFind',
          object: 'custom.job',
          filter: [{ field: 'day', op: 'lte', value: { $formula: 'ADDDAYS(today, -1)' } }],
          limit: 100,
        },
        {
          type: 'iterator',
          over: { $formula: 'found' },
          steps: [
            {
              type: 'notify',
              title: { $formula: 'item.title & " is late"' },
              opens: { object: 'custom.job', record: { $formula: 'item.id' } },
            },
          ],
        },
      ],
    });
  });

  it('say what they name that is not there', () => {
    const said = (w: Parameters<typeof flow>[0]): readonly string[] => flow(w).problems;
    expect(said({ steps: [{ do: 'notify', roles: ['Boss'], title: 'x' }] })[0]).toBe(
      'Workflow "W": there is no role "Boss"; the roles are Owner, Seller',
    );
    expect(said({ steps: [{ do: 'notify', roles: ['Owner'], title: '{Doer} has it' }] })).toEqual([
      'Workflow "W": "Doer" cannot be written in a text (person)',
    ]);
    expect(said({ when: { event: 'moved', object: 'Job', to: 'Paid' } })).toEqual(['Workflow "W": Job has no stage "Paid"']);
    expect(said({ when: { event: 'created' } })).toEqual(['Workflow "W": say which object it is about']);
    expect(said({ steps: [{ do: 'update', values: { Status: 'Done' } }] })).toEqual([
      'Workflow "W": Job\'s "Status" is not filled in by hand; use a move',
    ]);
    expect(said({ steps: [{ do: 'update', values: { For: 'Juma' } }] })).toEqual([
      'Workflow "W": "For" can only take a link of the record, such as {For}, or {this record}',
    ]);
    expect(said({ when: { event: 'schedule', object: 'Job' }, only: [{ field: 'Starts', is: 'equal', daysFromToday: 1 }] })).toEqual([
      'Workflow "W": "Starts" is not a date, so it cannot be compared with a day from today',
    ]);
  });
});
