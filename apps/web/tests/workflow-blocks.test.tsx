import type { WorkflowProps } from '@ew/shared/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component, ResolvedMetadata } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const c = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'tenant',
  propSources: {},
});
const field = (object: string, key: string, type: string, label: string, more: Record<string, unknown> = {}): Component =>
  c(`field:${object}.${key}`, 'field', { object, key, type, label, ...more });
const START = { name: 'Remind', trigger: { type: 'manual', object: 'custom.job' }, steps: [{ id: 'wait', type: 'delay', for: 'PT1H' }] };
const metadata = (): ResolvedMetadata => ({
  version: 3,
  modules: [],
  components: [
    c('object:custom.job', 'object', { key: 'custom.job', labelSingular: 'Job', labelPlural: 'Jobs', titleField: 'title' }),
    field('custom.job', 'title', 'text', 'Title'),
    field('custom.job', 'due', 'date', 'Due'),
    field('custom.job', 'kind', 'select', 'Kind', {
      options: [
        { id: 'service', label: 'Service' },
        { id: 'repair', label: 'Repair' },
      ],
    }),
    field('custom.job', 'mechanic', 'person', 'Mechanic'),
    field('custom.job', 'worth', 'money', 'Worth'),
    field('custom.job', 'customer', 'relation', 'Customer', { target: 'custom.customer' }),
    c('object:custom.customer', 'object', {
      key: 'custom.customer',
      labelSingular: 'Customer',
      labelPlural: 'Customers',
      titleField: 'name',
    }),
    field('custom.customer', 'name', 'text', 'Name'),
    field('custom.customer', 'phone', 'phone', 'Phone'),
    c('workflow:custom.remind', 'workflow', { ...START, enabled: true }),
  ],
  tenantEntries: [],
});

let api: FakeApi;
const open = async (): Promise<void> => {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/workflows/workflow:custom.remind`] })} />
    </Providers>,
  );
  await screen.findByLabelText('Workflow name');
};
const add = async (place: string, step: string): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: place }));
  fireEvent.click(await within(await screen.findByRole('dialog')).findByText(step));
};
const choose = async (label: string, option: string): Promise<void> => {
  const box = await waitFor(() => {
    const found = screen.getByRole<HTMLButtonElement>('combobox', { name: label });
    // Its options may still be on their way.
    expect(found.disabled).toBe(false);
    return found;
  });
  fireEvent.pointerDown(box, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
const data = async (button: string, group: string, label: string): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: button }));
  const heading = await screen.findByText(group, { selector: '[cmdk-group-heading]' });
  const items = heading.closest<HTMLElement>('[cmdk-group]');
  if (!items) throw new Error(`no group ${group}`);
  fireEvent.click(within(items).getByText(label));
};
const publish = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
};
const published = async (): Promise<WorkflowProps> => {
  let props: unknown;
  await waitFor(() => {
    const call = api.calls.findLast((x) => x.name === 'metadata.apply')?.input as
      { changeSet: { ops: { entry: { props: WorkflowProps } }[] } } | undefined;
    props = call?.changeSet.ops[0]?.entry.props;
    expect(props).toBeDefined();
  });
  return props as WorkflowProps;
};

beforeEach(() => {
  api = new FakeApi(metadata());
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('steps inside steps, on screen', () => {
  it('finds records by what they hold and does something with each, with data from what they link to', async () => {
    await open();
    await add('Add a step after step 1', 'Find records');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a filter' }));
    await choose('Field of filter 1', 'Due');
    await choose('Comparison of filter 1', 'is on or before');
    publish();
    expect((await screen.findByRole('alert')).textContent).toContain('Say what Due is compared with in "Find records".');
    await data('Insert data into Value', 'Workflow', 'Today');
    expect(screen.queryByRole('alert')).toBeNull();

    await add('Add a step after step 2', 'Repeat for each item');
    // It takes what was just found, and says what is still missing.
    publish();
    expect((await screen.findByRole('alert')).textContent).toContain('Add a step inside');
    await add('Add a step to For each item, first', 'Create a record');
    await choose('Object', 'Jobs');
    await data('Insert data into Title', 'Each item, its customer', 'Phone');
    expect(screen.getByText('Each item, its customer › Phone')).toBeTruthy();
    await choose('Kind', 'Repair');
    fireEvent.change(screen.getByLabelText('Due'), { target: { value: '2027-01-05' } });
    publish();
    expect((await published()).steps).toEqual([
      START.steps[0],
      { id: 'find', type: 'recordFind', object: 'custom.job', filter: [{ field: 'due', op: 'lte', value: { $formula: 'today' } }] },
      {
        id: 'each',
        type: 'iterator',
        over: { $formula: 'find' },
        steps: [
          {
            id: 'create',
            type: 'recordCreate',
            object: 'custom.job',
            values: { title: { $formula: 'item.customer.phone' }, kind: 'repair', due: '2027-01-05' },
          },
        ],
      },
    ]);
  });

  it('lets AI answer questions, with the choices of a field, and puts an answer into that field', async () => {
    await open();
    await add('Add a step after step 1', 'Use AI');
    fireEvent.click(await screen.findByRole('radio', { name: 'Answer questions' }));
    publish();
    expect((await screen.findByRole('alert')).textContent).toContain('Write every question of "Use AI".');
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'What kind of job is it?' } });
    publish();
    expect((await screen.findByRole('alert')).textContent).toContain('at least two choices');
    await choose('Choices of question 1 from a field', 'Job: Kind');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Choices of question 1').value).toBe('Service\nRepair');
    fireEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    fireEvent.change(screen.getByLabelText('Question 2'), { target: { value: 'How many hours?' } });
    await choose('Kind of answer 2', 'Number');
    await add('Add a step after step 2', 'Update a record');
    await data('Insert data into Kind', 'Step: Find out with AI: What kind of job is it?, How many hours?', 'What kind of job is it?');
    publish();
    expect((await published()).steps.slice(1)).toMatchObject([
      {
        type: 'aiAgent',
        questions: [
          {
            key: 'answer1',
            label: 'What kind of job is it?',
            type: 'choice',
            choices: [
              { id: 'service', label: 'Service' },
              { id: 'repair', label: 'Repair' },
            ],
          },
          { key: 'answer2', label: 'How many hours?', type: 'number' },
        ],
      },
      { type: 'recordUpdate', values: { kind: { $formula: expect.stringMatching(/\.answer1$/) as string } } },
    ]);
  });

  it('keeps a formula a formula while its box is empty', async () => {
    await open();
    await add('Add a step after step 1', 'Create a record');
    await choose('Object', 'Jobs');
    const box = (): HTMLElement => screen.getByLabelText('Title');
    const fx = (): HTMLElement => screen.getByRole('button', { name: 'Write Title as a formula' });
    fireEvent.click(fx());
    expect(fx().getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(fx());
    expect(fx().getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(fx());
    fireEvent.change(box(), { target: { value: 'TEXT(1)' } });
    fireEvent.change(box(), { target: { value: '' } });
    fireEvent.change(box(), { target: { value: 'TEXT(2)' } });
    publish();
    expect((await published()).steps[1]).toMatchObject({ values: { title: { $formula: 'TEXT(2)' } } });
  });

  it('keeps the words of a notice a formula too, which start as empty text', async () => {
    await open();
    await add('Add a step after step 1', 'Notify people');
    fireEvent.click(await screen.findByRole('button', { name: 'Write What it says as a formula' }));
    fireEvent.change(screen.getByLabelText('What it says'), { target: { value: '"Low: " & record.title' } });
    publish();
    expect(JSON.stringify((await published()).steps[1])).toContain(JSON.stringify({ $formula: '"Low: " & record.title' }));
  });

  it('finds records by one thing or another', async () => {
    await open();
    await add('Add a step after step 1', 'Find records');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a filter' }));
    await choose('Field of filter 1', 'Kind');
    await choose('Value', 'Repair');
    fireEvent.click(screen.getByRole('button', { name: 'Or something else for filter 1' }));
    await choose('Field of filter 1, or 1', 'Due');
    publish();
    expect((await screen.findByRole('alert')).textContent).toContain('Say what Due is compared with in "Find records".');
    await choose('Comparison of filter 1, or 1', 'is empty');
    publish();
    expect((await published()).steps[1]).toMatchObject({
      filter: [{ field: 'kind', op: 'eq', value: 'repair', or: [{ field: 'due', op: 'isNull', value: true }] }],
    });
  });

  it('chooses a path by a sentence, with steps on each path and otherwise', async () => {
    await open();
    await add('Add a step after step 1', 'Choose a path');
    fireEvent.change(await screen.findByLabelText('Name of path 1'), { target: { value: 'Repairs' } });
    publish();
    expect((await screen.findByRole('alert')).textContent).toContain('Say when "Repairs"');
    await data('Add a condition', 'Trigger: the job', 'Kind');
    await choose('Value of condition 1', 'Repair');
    await data('Add a condition', 'Trigger: the job, its customer', 'Name');
    await choose('Taken when: how many must hold', 'At least one is true');
    await add('Add a step to Repairs, first', 'Wait');
    await add('Add a step to Otherwise, first', 'Stop with a message');
    fireEvent.change(await screen.findByLabelText('What it says'), { target: { value: '007' } });
    // A step inside is opened from the canvas, and removed from its own path only.
    await add('Add a step to Repairs, after step 1', 'Wait');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Step actions' }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove this step' }));
    publish();
    expect((await published()).steps[1]).toEqual({
      id: 'choose',
      type: 'branch',
      branches: [
        {
          when: '(NOT ISBLANK(record.kind) AND record.kind = "repair") OR (NOT ISBLANK(record.customer.name))',
          label: 'Repairs',
          steps: [{ id: 'delay', type: 'delay', for: 'PT1H' }],
        },
      ],
      otherwise: [{ id: 'fail', type: 'fail', message: '007' }],
    });
  });

  it('is started by chosen fields of a record made or changed, and goes on only if something holds', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(await within(await screen.findByRole('dialog')).findByText('When a record changes'));
    await choose('Object', 'Jobs');
    await choose('When a record', 'is created or updated');
    await choose('Watch a field', 'Due');
    expect(screen.getByRole('button', { name: 'Do not watch Due' })).toBeTruthy();
    await add('Add a step first', 'Continue only if');
    publish();
    expect((await screen.findByRole('alert')).textContent).toContain('Say what must be true');
    await data('Add a condition', 'Trigger: the job', 'Due');
    await add('Add a step after step 1', 'Create or update a record');
    await choose('Object', 'Customers');
    await choose('Find it by', 'Phone');
    publish();
    expect((await screen.findByRole('alert')).textContent).toContain('Fill in Phone');
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '0712000001' } });
    fireEvent.change(screen.getByLabelText('Step name'), { target: { value: 'Keep the caller' } });
    publish();
    const w = await published();
    expect(w.trigger).toEqual({ type: 'recordEvent', object: 'custom.job', event: 'saved', fields: ['due'] });
    expect(w.steps.slice(0, 2)).toEqual([
      { id: 'check', type: 'onlyIf', when: 'NOT ISBLANK(record.due)' },
      {
        id: 'save',
        type: 'recordUpsert',
        object: 'custom.customer',
        match: 'phone',
        values: { phone: '0712000001' },
        name: 'Keep the caller',
      },
    ]);
    // It is called by its own name from now on.
    expect(screen.getByRole('button', { name: /Keep the caller/ })).toBeTruthy();
  });

  it('asks whoever started it, and moves and copies steps', async () => {
    await open();
    await add('Add a step after step 1', 'Ask for information');
    fireEvent.change(await screen.findByLabelText('Question 1'), { target: { value: 'Which bay?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    fireEvent.change(await screen.findByLabelText('Question 2'), { target: { value: 'Is it urgent?' } });
    await choose('Kind of question 2', 'Yes or no');
    const act = async (label: string): Promise<void> => {
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Step actions' }), { button: 0, ctrlKey: false });
      fireEvent.click(await screen.findByRole('menuitem', { name: label }));
    };
    await act('Move up');
    await act('Duplicate step');
    publish();
    const ask = {
      type: 'form',
      title: 'Please fill this in',
      assignees: { users: [{ $formula: 'startedBy' }] },
      fields: [
        { key: 'question1', label: 'Which bay?', type: 'text', required: true },
        { key: 'question2', label: 'Is it urgent?', type: 'bool', required: true },
      ],
    };
    expect((await published()).steps).toEqual([{ id: 'ask', ...ask }, { id: 'ask2', ...ask }, START.steps[0]]);
  });

  it('shares work out among a role, by who has the fewest, and gives the one it picked to the next step', async () => {
    api.roles = [
      { key: 'owner', label: 'Owner' },
      { key: 'mechanic', label: 'Mechanic' },
    ];
    await open();
    await add('Add a step after step 1', 'Share out');
    await choose('Among', 'People with the role Mechanic');
    await choose('Who is next', 'Whoever has the fewest');
    expect(await screen.findByText('Jobs, by mechanic')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add a filter' }));
    await choose('Field of filter 1', 'Kind');
    publish();
    expect((await screen.findByRole('alert')).textContent).toContain('Say what Kind is compared with in "Share out".');
    await choose('Value', 'Repair');
    await add('Add a step after step 2', 'Update a record');
    await data('Insert data into Mechanic', 'Step: Share out to whoever has the fewest', 'Who it is');
    publish();
    expect((await published()).steps.slice(1)).toEqual([
      {
        id: 'share',
        type: 'share',
        among: { role: 'mechanic' },
        how: 'fewest',
        load: { object: 'custom.job', field: 'mechanic', filter: [{ field: 'kind', op: 'eq', value: 'repair' }] },
      },
      {
        id: 'update',
        type: 'recordUpdate',
        object: 'custom.job',
        record: { $formula: 'record.id' },
        values: { mechanic: { $formula: 'share.person' } },
      },
    ]);
  });

  it('adds records up, all together or for each of something', async () => {
    await open();
    await add('Add a step after step 1', 'Add up records');
    await choose('Object', 'Jobs');
    fireEvent.click(await screen.findByLabelText('Worth'));
    // One total of them all is used as it is.
    await add('Add a step after step 2', 'Stop with a message');
    await data('Insert data into What it says', 'Step: Add up jobs', 'Worth');
    fireEvent.click(screen.getByRole('button', { name: /^Add up records/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Group them' }));
    await choose('For each, 1', 'Customer: Name');
    publish();
    const steps = (await published()).steps;
    expect(steps[1]).toEqual({
      id: 'totals',
      type: 'recordGroups',
      object: 'custom.job',
      groupBy: [{ field: 'customer.name', as: 'customerName' }],
      sums: ['worth'],
      filter: [],
    });
    expect(steps[2]).toMatchObject({ message: { $formula: 'TEXT(FIRST(totals).worth)' } });
  });

  it('runs code with named values in and named results out', async () => {
    await open();
    await add('Add a step after step 1', 'Run code');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a value' }));
    fireEvent.blur(screen.getByLabelText('Name of value 1'), { target: { value: 'job title' } });
    await data('Insert data into input.jobTitle', 'Trigger: the job', 'Title');
    fireEvent.change(screen.getByLabelText('Code (JavaScript)'), { target: { value: 'return { size: input.jobTitle.length };' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a result' }));
    fireEvent.blur(screen.getByLabelText('Name of result 1'), { target: { value: 'size' } });
    await choose('Kind of result 1', 'Number');
    publish();
    expect((await published()).steps[1]).toEqual({
      id: 'code',
      type: 'code',
      language: 'javascript',
      input: { jobTitle: { $formula: 'record.title' } },
      source: 'return { size: input.jobTitle.length };',
      outputs: { size: 'number' },
    });
  });

  it('writes a choice in a text by its label', async () => {
    await open();
    await add('Add a step after step 1', 'Stop with a message');
    await data('Insert data into What it says', 'Trigger: the job', 'Kind');
    publish();
    expect((await published()).steps[1]).toMatchObject({
      message: { $formula: 'IF(COALESCE(record.kind, "") = "service", "Service", IF(COALESCE(record.kind, "") = "repair", "Repair", ""))' },
    });
  });

  it('is tried as it is written, before it is published, on the record that is chosen', async () => {
    const at = '2026-12-30T10:00:00.000Z';
    api.records = [
      {
        id: 'job-1',
        object: 'custom.job',
        version: 1,
        values: { title: 'Brakes' },
        createdAt: at,
        updatedAt: at,
        createdBy: { type: 'user', id: 'me' },
        updatedBy: { type: 'user', id: 'me' },
      },
    ];
    api.tried = {
      status: 'failed',
      starts: true,
      startedAt: at,
      finishedAt: at,
      trigger: { type: 'manual', record: { id: 'job-1', title: 'Brakes' } },
      error: { step: 'fail', code: 'WORKFLOW_FAILED', message: 'No parts' },
      definition: { ...START, steps: [...START.steps, { id: 'fail', type: 'fail', message: 'No parts' }] },
      steps: [
        { path: 'wait', status: 'done', output: { waitedUntil: at }, startedAt: at, at },
        { path: 'fail', status: 'failed', output: null, error: { code: 'WORKFLOW_FAILED', message: 'No parts' }, at },
      ],
    };
    await open();
    await add('Add a step after step 1', 'Stop with a message');
    // What is not finished cannot be tried either.
    fireEvent.click(screen.getByRole('button', { name: 'Try it' }));
    expect((await screen.findByRole('alert')).textContent).toContain('It cannot be tried yet.');
    fireEvent.change(await screen.findByLabelText('What it says'), { target: { value: 'No parts' } });
    fireEvent.click(screen.getByRole('button', { name: 'Try it' }));
    await choose('Which job', 'Brakes');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Try it' }));
    const bar = await screen.findByRole('region', { name: 'Try' });
    expect(bar.textContent).toContain('Would fail');
    expect(bar.textContent).toContain('No parts');
    expect(bar.textContent).toContain('Nothing was saved or sent.');
    expect(api.calls.findLast((x) => x.name === 'workflows.try')?.input).toEqual({
      props: { ...START, steps: [...START.steps, { id: 'fail', type: 'fail', message: 'No parts' }] },
      recordIds: ['job-1'],
    });
    expect(api.calls.some((x) => x.name === 'metadata.apply')).toBe(false);
    expect(screen.getByRole('button', { name: /Wait.*Succeeded/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    fireEvent.click(within(bar).getByRole('button', { name: 'Back to editing' }));
    expect(await screen.findByRole('button', { name: 'Try it' })).toBeTruthy();
  });
});
