import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component, ResolvedMetadata } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const DEAL = '0190f5a2-0000-7000-8000-0000000000a1';
const comp = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'module:crm',
  propSources: {},
});
const report = comp('report:crm.pnl', 'report', {
  name: 'Profit and loss',
  period: 'range',
  compare: 'none',
  datasets: {
    monthly: {
      kind: 'groups',
      object: 'crm.deal',
      date: 'closeDate',
      dimensions: [{ id: 'month', field: 'closeDate', bucket: 'month' }],
      measures: [{ id: 'net', label: 'Net profit', op: 'sum', field: 'amount' }],
    },
  },
  elements: [
    { id: 'net', kind: 'kpi', dataset: 'monthly', measures: ['net'] },
    { id: 'trend', kind: 'bar', dataset: 'monthly', measures: ['net'], title: 'Net profit by month' },
  ],
});
const metadata = (): ResolvedMetadata => ({
  version: 7,
  modules: [{ key: 'crm', version: '1.0.0' }],
  components: [
    comp('object:crm.deal', 'object', { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals', titleField: 'name' }),
    comp('field:crm.deal.name', 'field', { object: 'crm.deal', key: 'name', type: 'text', label: 'Name', required: true }),
    comp('field:crm.deal.amount', 'field', { object: 'crm.deal', key: 'amount', type: 'money', label: 'Amount' }),
    report,
  ],
  tenantEntries: [],
});
const task = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: '0190f5a2-0000-7000-8000-0000000000t1',
  runId: 'r1',
  kind: 'approval',
  title: 'Approve a big deal',
  roles: ['manager'],
  users: [],
  status: 'open',
  createdAt: '2026-12-23T08:00:00.000Z',
  workflow: { id: 'workflow:crm.big', name: 'Big deals' },
  about: { object: 'crm.deal', id: DEAL, label: 'Acme mill' },
  askedBy: { id: 'u2', name: 'Peter Kamau' },
  decidedBy: null,
  canAnswer: true,
  ...over,
});

let api: FakeApi;
function open(path: string): void {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={router} />
    </Providers>,
  );
}
const last = (name: string) => api.calls.filter((c) => c.name === name).at(-1)?.input;

beforeEach(() => {
  api = new FakeApi(metadata());
  api.records = [
    {
      id: DEAL,
      object: 'crm.deal',
      version: 1,
      createdAt: '',
      updatedAt: '',
      createdBy: { type: 'user', id: 'u1' },
      updatedBy: { type: 'user', id: 'u1' },
      values: { name: 'Acme mill', amount: { amount: '1250000', currency: 'KES' } },
    },
  ];
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('workspace start (spec workspace-start)', () => {
  it('opens on the first sidebar entry, with the setup checklist for owners, and hides it for now', async () => {
    open(`/w/${WS}`);
    expect(await screen.findByRole('heading', { name: 'Deals', level: 1 })).toBeTruthy();
    const card = await screen.findByRole('region', { name: 'Finish setting up' });
    expect(within(card).getByText(/Four of six done/)).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Add logo' }).getAttribute('href')).toBe(`/w/${WS}/settings/branding`);
    fireEvent.click(within(card).getByRole('button', { name: 'Hide for now' }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Finish setting up' })).toBeNull();
    });
    expect(last('setup.dismiss')).toEqual({ hidden: true });
  });

  it('sends a new owner to onboarding once, then to the start page', async () => {
    api.setup = { ...api.setup, confirmed: [] };
    open(`/w/${WS}`);
    expect(await screen.findByRole('heading', { name: 'What is your business called?' })).toBeTruthy();
    cleanup();
    open(`/w/${WS}`);
    expect(await screen.findByRole('heading', { name: 'Deals', level: 1 })).toBeTruthy();
  });

  it('opens on the workspace’s start page', async () => {
    api.settings = { ...api.settings, start: { page: 'report:crm.pnl' } };
    open(`/w/${WS}`);
    expect(await screen.findByRole('heading', { name: 'Profit and loss', level: 1 })).toBeTruthy();
  });

  it('saves the workspace start page in Settings', async () => {
    open(`/w/${WS}/settings/start`);
    const group = await screen.findByRole('radiogroup', { name: 'Open on' });
    fireEvent.click(within(group).getByRole('radio', { name: 'Profit and loss' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(last('workspace.update')).toEqual({ start: { page: 'report:crm.pnl' } });
    });
  });
});

describe('approvals', () => {
  it('lists what waits on you with a badge, and decides with a comment', async () => {
    api.tasks = [
      task(),
      task({
        id: 't2',
        kind: 'form',
        title: 'Count the stock',
        about: undefined,
        fields: [{ key: 'qty', label: 'Counted', type: 'number', required: true }],
      }),
    ];
    open(`/w/${WS}/approvals`);
    const nav = await screen.findByRole('navigation', { name: 'Workspace' });
    await within(nav).findByText(/2 waiting on you/);
    const tabs = await screen.findByRole('tablist', { name: 'Approvals' });
    expect(
      within(tabs)
        .getByRole('tab', { name: /Waiting on me/ })
        .getAttribute('aria-selected'),
    ).toBe('true');
    fireEvent.click(await screen.findByRole('button', { name: 'Acme mill' }));
    const panel = await screen.findByRole('complementary', { name: 'Decide' });
    expect(within(panel).getByRole('heading', { name: 'Approve a big deal' })).toBeTruthy();
    expect(within(panel).getByRole('link', { name: 'Acme mill' }).getAttribute('href')).toBe(`/w/${WS}/o/crm.deal/${DEAL}`);
    expect(within(panel).getByText(/Peter Kamau/)).toBeTruthy();
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Comment' }), { target: { value: 'Fine' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(last('workflows.answer')).toEqual({ taskId: task()['id'], decision: 'approved', comment: 'Fine' });
    });
    // Decided ones are kept, with who decided.
    fireEvent.click(within(tabs).getByRole('tab', { name: 'Decided' }));
    expect(await screen.findByText('Approved by Amina Otieno')).toBeTruthy();
  });

  it('sends each answer of a form as its kind of question takes it', async () => {
    api.tasks = [
      task({
        kind: 'form',
        title: 'Before we call',
        fields: [
          { key: 'day', label: 'When', type: 'date', required: true },
          { key: 'worth', label: 'Worth', type: 'money', required: true },
          { key: 'urgent', label: 'Urgent', type: 'bool', required: true },
          { key: 'more', label: 'Anything else', type: 'text' },
        ],
      }),
    ];
    open(`/w/${WS}/o/crm.deal/${DEAL}`);
    const waits = await screen.findByRole('region', { name: 'Waiting for your answer' });
    fireEvent.click(within(waits).getByRole('link', { name: 'Fill in' }));
    const ask = await screen.findByRole('complementary', { name: 'Decide' });
    fireEvent.change(within(ask).getByLabelText(/^When/), { target: { value: '2027-01-04' } });
    fireEvent.change(within(ask).getByLabelText(/^Worth/), { target: { value: '1500.50' } });
    fireEvent.pointerDown(within(ask).getByRole('combobox', { name: /^Urgent/ }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('option', { name: 'No' }));
    fireEvent.click(within(ask).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(last('workflows.answer')).toMatchObject({
        values: { day: '2027-01-04', worth: { amount: '1500.50', currency: expect.stringMatching(/^[A-Z]{3}$/) as string }, urgent: false },
      });
    });
  });

  it('shows on the record: decide there when it waits on you, else what it waits on', async () => {
    api.tasks = [task()];
    open(`/w/${WS}/o/crm.deal/${DEAL}`);
    const ask = await screen.findByRole('region', { name: 'Waiting for your approval' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Reject' }));
    await waitFor(() => {
      expect(last('workflows.answer')).toMatchObject({ decision: 'rejected' });
    });
    cleanup();
    api.tasks = [task({ canAnswer: false })];
    open(`/w/${WS}/o/crm.deal/${DEAL}`);
    const waiting = await screen.findByRole('region', { name: 'Waiting for approval' });
    expect(within(waiting).getByText(/from Manager/)).toBeTruthy();
  });

  it('tells you under the bell and opens what it is about', async () => {
    api.notices = [
      {
        id: 'n1',
        kind: 'approvalAssigned',
        title: 'Approve a big deal: Acme mill',
        body: 'Asked by Peter Kamau in Big deals',
        link: { task: 't1', tab: 'waiting' },
        createdAt: '2026-12-23T08:00:00.000Z',
        read: false,
      },
    ];
    open(`/w/${WS}/o/crm.deal`);
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    fireEvent.click(await screen.findByRole('button', { name: /Approve a big deal: Acme mill/ }));
    await waitFor(() => {
      expect(last('notifications.read')).toEqual({ ids: ['n1'] });
    });
    expect(await screen.findByRole('heading', { name: 'Approvals', level: 1 })).toBeTruthy();
  });

  it('opens old inbox links as Approvals', async () => {
    open(`/w/${WS}/inbox`);
    expect(await screen.findByRole('heading', { name: 'Approvals', level: 1 })).toBeTruthy();
  });
});

describe('dashboards', () => {
  it('pins a report block to a new dashboard of your own', async () => {
    open(`/w/${WS}/r/crm.pnl`);
    fireEvent.click(await screen.findByRole('button', { name: 'Pin Net profit by month to a dashboard' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Dashboard name' }), { target: { value: 'My week' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pin' }));
    await waitFor(() => {
      expect(last('dashboards.pin')).toEqual({ report: 'report:crm.pnl', block: 'trend', to: { name: 'My week', shared: false } });
    });
  });

  it('shows where blocks came from only in edit mode, and saves the arrangement', async () => {
    api.dashboards['mine:0190f5a2-0000-7000-8000-0000000000d9'] = {
      id: 'mine:0190f5a2-0000-7000-8000-0000000000d9',
      shared: false,
      version: 3,
      props: {
        name: 'My week',
        kind: 'dashboard',
        period: 'range',
        datasets: { pin1: (report.props['datasets'] as Record<string, unknown>)['monthly'] },
        elements: [
          { id: 'pin1', kind: 'kpi', dataset: 'pin1', measures: ['net'], width: 3, source: { report: 'report:crm.pnl', block: 'net' } },
          {
            id: 'pin2',
            kind: 'bar',
            dataset: 'pin1',
            measures: ['net'],
            title: 'Net profit by month',
            source: { report: 'report:crm.pnl', block: 'trend' },
          },
        ],
      },
    };
    open(`/w/${WS}/d/mine:0190f5a2-0000-7000-8000-0000000000d9`);
    expect(await screen.findByRole('heading', { name: 'My week', level: 1 })).toBeTruthy();
    await screen.findByRole('region', { name: 'Net profit by month' });
    expect(screen.queryByRole('link', { name: 'From Profit and loss' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findAllByRole('link', { name: 'From Profit and loss' })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Net profit by month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save dashboard' }));
    await waitFor(() => {
      expect(last('dashboards.save')).toMatchObject({ id: 'mine:0190f5a2-0000-7000-8000-0000000000d9', version: 3 });
    });
    const saved = last('dashboards.save') as { props: { elements: { id: string }[] } };
    expect(saved.props.elements.map((b) => b.id)).toEqual(['pin1']);
  });

  it('lists dashboards and reports on the Reports page', async () => {
    api.dashboards['report:dashboard.team'] = {
      id: 'report:dashboard.team',
      shared: true,
      version: 7,
      props: { name: 'Team', elements: [{}] },
    };
    open(`/w/${WS}/reports`);
    const main = await screen.findByRole('main');
    expect((await within(main).findByRole('link', { name: /Team/ })).getAttribute('href')).toBe(`/w/${WS}/d/dashboard.team`);
    expect(
      within(screen.getByRole('main'))
        .getByRole('link', { name: /Profit and loss/ })
        .getAttribute('href'),
    ).toBe(`/w/${WS}/r/crm.pnl`);
  });
});

describe('onboarding', () => {
  it('suggests settings from the country and saves them with the step', async () => {
    open(`/w/${WS}/setup?step=place`);
    fireEvent.click(await screen.findByRole('combobox', { name: 'Country' }));
    fireEvent.click(await screen.findByRole('option', { name: 'United States' }));
    expect(await screen.findByText('Suggested for United States')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => {
      expect(last('setup.confirm')).toEqual({ step: 'place' });
    });
    expect(last('workspace.update')).toEqual({
      locale: {
        country: 'US',
        timeZone: 'America/New_York',
        weekStart: 'sunday',
        dateFormat: 'MM/DD/YYYY',
        numberFormat: '1,234.56',
        timeFormat: '12h',
      },
    });
    expect(await screen.findByRole('heading', { name: 'Which currency do you count in?' })).toBeTruthy();
  });

  it('picks one path: choosing modules shows what each adds, then adds them in one change', async () => {
    api.metadata = { ...api.metadata, modules: [] };
    open(`/w/${WS}/setup?step=work`);
    fireEvent.click(await screen.findByRole('radio', { name: /Choose modules yourself/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const list = await screen.findByRole('navigation', { name: 'Modules' });
    fireEvent.click(await within(list).findByRole('checkbox', { name: 'Add CRM' }));
    expect(await screen.findByRole('region', { name: 'CRM' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 module' }));
    await waitFor(() => {
      expect(last('setup.confirm')).toEqual({ step: 'work' });
    });
    expect(last('metadata.apply')).toMatchObject({ changeSet: { ops: [{ op: 'installModule', module: 'crm', version: '1.0.0' }] } });
  });

  it('drafts a setup with the assistant, shows each record, and applies it with the modules that fit', async () => {
    api.moduleSuggestions = [
      {
        key: 'accounting',
        name: 'Accounting',
        version: '1.0.0',
        covers: [{ name: 'Lease', object: 'accounting.contract', label: 'Contract' }],
        requires: [],
      },
    ];
    open(`/w/${WS}/setup?step=assistant`);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Describe your business' }), {
      target: { value: 'We rent out flats and track leases.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Draft my setup' }));
    // It asks first, with a suggested answer to keep or change.
    expect(await screen.findByDisplayValue('Yes, one month')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Draft my setup' }));
    const setup = await screen.findByRole('navigation', { name: 'Suggested setup' }, { timeout: 3000 });
    expect(within(setup).getByRole('button', { name: 'Accounting' })).toBeTruthy();
    expect(within(setup).getByRole('button', { name: 'Lease' })).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Lease' })).toBeTruthy();
    await screen.findByText(/Checked: nothing clashes/);
    fireEvent.click(screen.getByRole('button', { name: 'Apply setup' }));
    await waitFor(() => {
      expect(last('setup.confirm')).toEqual({ step: 'work' });
    });
    expect(last('composer.apply')).toMatchObject({ modules: ['accounting'], blueprint: { objects: [{ name: 'Lease' }] } });
  });
});

describe('the assistant', () => {
  it('shows what it is looking at, then the answer as it is written', async () => {
    const step = (): { wait: Promise<void>; go: () => void } => {
      let go = (): void => undefined;
      const wait = new Promise<void>((r) => (go = r));
      return { wait, go };
    };
    const [words, end] = [step(), step()];
    api.assistantAnswers = [{ text: 'Two deals are open.' }];
    api.parts = [
      () => Promise.resolve({ part: { doing: 'List records' } }),
      () => words.wait.then(() => ({ part: { text: 'Two de' } })),
      () => end.wait.then(() => ({ part: { text: 'Two deals are' } })),
    ];
    open(`/w/${WS}`);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Assistant' }))[0] as HTMLElement);
    const panel = await screen.findByRole('dialog', { name: 'Assistant' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Ask the assistant' }), { target: { value: 'Which deals are open?' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Send' }));
    expect(await within(panel).findByText('List records')).toBeTruthy();
    words.go();
    expect(await within(panel).findByText('Two de')).toBeTruthy();
    end.go();
    expect(await within(panel).findByText('Two deals are open.')).toBeTruthy();
    expect(within(panel).queryByText('Two deals are')).toBeNull();
  });

  it('answers from any page with the page it is on, links records, and keeps the conversation', async () => {
    api.assistantAnswers = [
      {
        text: 'Acme mill is the only open deal.',
        records: [{ object: 'crm.deal', id: DEAL, label: 'Acme mill' }],
        table: { columns: ['Deal', 'Amount'], rows: [['Acme mill', 'KES 1,250,000']] },
        used: [{ command: 'records.list', title: 'List records', ok: true }],
      },
      { text: 'It was created by Amina.' },
    ];
    open(`/w/${WS}/o/crm.deal/${DEAL}`);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Assistant' }))[0] as HTMLElement);
    const panel = await screen.findByRole('dialog', { name: 'Assistant' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Ask the assistant' }), { target: { value: 'Which deals are open?' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Send' }));
    expect(await within(panel).findByText('Acme mill is the only open deal.')).toBeTruthy();
    expect(last('assistant.ask')).toEqual({
      message: 'Which deals are open?',
      page: { path: `/o/crm.deal/${DEAL}`, object: 'crm.deal', record: DEAL },
    });
    expect(within(panel).getByRole('link', { name: 'Acme mill' }).getAttribute('href')).toBe(`/w/${WS}/o/crm.deal/${DEAL}`);
    expect(within(panel).getByRole('cell', { name: 'KES 1,250,000' })).toBeTruthy();
    expect(within(panel).getByText('Looked at: List records')).toBeTruthy();
    // The next question continues the same conversation.
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Ask the assistant' }), { target: { value: 'Who made it?' } });
    fireEvent.keyDown(within(panel).getByRole('textbox', { name: 'Ask the assistant' }), { key: 'Enter' });
    expect(await within(panel).findByText('It was created by Amina.')).toBeTruthy();
    expect(last('assistant.ask')).toMatchObject({ thread: api.threads[0]?.id, message: 'Who made it?' });
    // Earlier conversations open again from the history, and can be deleted.
    fireEvent.click(within(panel).getByRole('button', { name: 'New conversation' }));
    expect(within(panel).queryByText('It was created by Amina.')).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Your conversations' }));
    fireEvent.click(await within(panel).findByRole('button', { name: /^Which deals are open\?/ }));
    expect(await within(panel).findByText('It was created by Amina.')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Your conversations' }));
    fireEvent.click(await within(panel).findByRole('button', { name: 'Delete Which deals are open?' }));
    await waitFor(() => {
      expect(api.threads).toEqual([]);
    });
  });

  it('opens a proposed change in Build with AI, ready to check and apply', async () => {
    api.assistantAnswers = [
      {
        text: 'Here is the change, ready to check: Lease.',
        proposal: { request: 'Track leases of flats', blueprint: api.blueprint, matches: [], modules: [] },
      },
    ];
    open(`/w/${WS}/o/crm.deal`);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Assistant' }))[0] as HTMLElement);
    const panel = await screen.findByRole('dialog', { name: 'Assistant' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Ask the assistant' }), { target: { value: 'We need leases' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Send' }));
    fireEvent.click(await within(panel).findByRole('button', { name: 'Review in Build with AI' }));
    expect(await screen.findByRole('heading', { name: 'Build with AI', level: 1 })).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Lease' })).toBeTruthy();
    await screen.findByText(/Checked: nothing clashes/);
    fireEvent.click(screen.getByRole('button', { name: 'Apply change' }));
    await waitFor(() => {
      expect(last('composer.apply')).toMatchObject({ blueprint: { objects: [{ name: 'Lease' }] } });
    });
  });

  it('shows a proposed change for confirmation, naming the records, and runs nothing until confirmed', async () => {
    api.assistantAnswers = [
      {
        text: 'Delete the deal Acme mill.',
        action: {
          id: '0190f5a2-0000-7000-8000-0000000000c1',
          command: 'records.delete',
          title: 'Delete a record',
          text: 'Delete the deal Acme mill.',
          destructive: true,
          records: [{ object: 'crm.deal', id: DEAL, label: 'Acme mill' }],
          status: 'waiting',
          expiresAt: '2026-12-23T10:15:00.000Z',
        },
      },
    ];
    open(`/w/${WS}/o/crm.deal`);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Assistant' }))[0] as HTMLElement);
    const panel = await screen.findByRole('dialog', { name: 'Assistant' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Ask the assistant' }), { target: { value: 'Delete Acme mill' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Send' }));
    const card = await within(panel).findByRole('region', { name: 'Confirm a change that deletes or takes away' });
    expect(within(card).getByRole('link', { name: 'Acme mill' })).toBeTruthy();
    expect(within(card).getByText('It may not be possible to undo this.')).toBeTruthy();
    expect(api.calls.some((c) => c.name === 'assistant.confirm')).toBe(false);
    fireEvent.click(within(card).getByRole('button', { name: 'Yes, delete a record' }));
    expect(await within(panel).findByText('Done: delete a record.')).toBeTruthy();
    expect(last('assistant.confirm')).toEqual({
      thread: api.threads[0]?.id,
      action: '0190f5a2-0000-7000-8000-0000000000c1',
      decision: 'confirm',
    });
    expect(within(panel).queryByRole('button', { name: 'Yes, delete a record' })).toBeNull();
  });

  it('says when AI is not set up, and where to set it up', async () => {
    api.aiConfigured = false;
    open(`/w/${WS}/o/crm.deal`);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Assistant' }))[0] as HTMLElement);
    const panel = await screen.findByRole('dialog', { name: 'Assistant' });
    expect(await within(panel).findByText('AI is not set up in this workspace')).toBeTruthy();
    expect(within(panel).getByRole('link', { name: 'Set up AI' }).getAttribute('href')).toBe(`/w/${WS}/settings/ai`);
  });
});
