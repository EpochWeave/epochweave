import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { displayFormats } from '@ew/ui/components';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component, ResolvedMetadata } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const comp = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'module:crm',
  propSources: {},
});

const metadata = (): ResolvedMetadata => ({
  version: 7,
  modules: [{ key: 'crm', version: '1.0.0' }],
  components: [
    comp('object:crm.deal', 'object', { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals', titleField: 'name' }),
    comp('field:crm.deal.name', 'field', { object: 'crm.deal', key: 'name', type: 'text', label: 'Name', required: true }),
    comp('field:crm.deal.amount', 'field', { object: 'crm.deal', key: 'amount', type: 'money', label: 'Amount' }),
    comp('field:crm.deal.status', 'field', { object: 'crm.deal', key: 'status', type: 'status', label: 'Stage' }),
    comp('flow:crm.deal', 'flow', {
      object: 'crm.deal',
      field: 'status',
      name: 'Deal stages',
      initial: 'open',
      states: {
        open: { label: 'Open', on: { qualify: { target: 'qualified', label: 'Qualify' }, win: { target: 'won' } } },
        qualified: { label: 'Qualified' },
        won: { label: 'Won', type: 'final' },
      },
    }),
  ],
  tenantEntries: [],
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

beforeEach(() => {
  api = new FakeApi(metadata());
  api.records = [
    {
      id: '0190f5a2-0000-7000-8000-0000000000a1',
      object: 'crm.deal',
      version: 1,
      createdAt: '',
      updatedAt: '',
      createdBy: { type: 'user', id: 'u1' },
      updatedBy: { type: 'user', id: 'u1' },
      values: { name: 'Acme mill', amount: { amount: '1250000.5', currency: 'KES' }, status: 'open' },
    },
  ];
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('web app', () => {
  it('sends people without a session to sign in, and back afterwards', async () => {
    window.localStorage.clear();
    open(`/w/${WS}/o/crm.deal`);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
  });

  it('draws lists from metadata: columns, labels and exact amounts', async () => {
    open(`/w/${WS}/o/crm.deal`);
    const grid = await screen.findByRole('grid', { name: 'Deals' });
    expect(
      within(grid)
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
        .filter(Boolean),
    ).toEqual(['Name', 'Amount', 'Stage']);
    await waitFor(() => {
      expect(within(grid).getByRole('button', { name: 'Acme mill' })).toBeTruthy();
    });
    expect(within(grid).getByText(/KES\s?1,250,000\.50/)).toBeTruthy();
    expect(within(grid).getByText('Open')).toBeTruthy();
    expect(await screen.findByText('1 deal')).toBeTruthy();
  });

  it('filters from the view bar, prefills new records from the filter, and saves the view for you', async () => {
    const first = api.records[0];
    if (!first) throw new Error('fixture missing');
    api.records.push({ ...first, id: '0190f5a2-0000-7000-8000-0000000000a2', values: { name: 'Birch farm', status: 'won' } });
    open(`/w/${WS}/o/crm.deal`);
    const grid = await screen.findByRole('grid', { name: 'Deals' });
    await within(grid).findByRole('button', { name: 'Birch farm' });
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Stage' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Open' }));
    await waitFor(() => {
      expect(within(grid).queryByRole('button', { name: 'Birch farm' })).toBeNull();
    });
    const listed = api.calls.filter((c) => c.name === 'records.list').at(-1);
    expect(listed?.input['filter']).toEqual([{ field: 'status', op: 'in', value: ['open'] }]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(await screen.findByRole('button', { name: 'Stage is any of Open' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Save as new view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as a new view' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Open deals' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save view' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'views.save')?.input).toMatchObject({
        visibility: 'personal',
        props: { object: 'crm.deal', name: 'Open deals', kind: 'table', filter: [{ field: 'status', op: 'in', value: ['open'] }] },
      });
    });
  });

  it('lets through what meets one condition or another, from one filter', async () => {
    const first = api.records[0];
    if (!first) throw new Error('fixture missing');
    api.records.push(
      { ...first, id: '0190f5a2-0000-7000-8000-0000000000a2', values: { name: 'Birch farm', status: 'won' } },
      { ...first, id: '0190f5a2-0000-7000-8000-0000000000a3', values: { name: 'Cedar inn', status: 'won' } },
    );
    open(`/w/${WS}/o/crm.deal`);
    const grid = await screen.findByRole('grid', { name: 'Deals' });
    await within(grid).findByRole('button', { name: 'Birch farm' });
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Stage' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Open' }));
    fireEvent.click(screen.getByRole('button', { name: 'Or' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Name' }));
    fireEvent.change(within(await screen.findByRole('group', { name: 'or Name' })).getByLabelText('Value'), { target: { value: 'birch' } });
    await waitFor(() => {
      expect(within(grid).queryByRole('button', { name: 'Cedar inn' })).toBeNull();
    });
    expect(await within(grid).findByRole('button', { name: 'Birch farm' })).toBeTruthy();
    expect(within(grid).getByRole('button', { name: 'Acme mill' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Stage is any of Open or Name contains birch' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Stage' }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(await screen.findByRole('button', { name: 'Name contains birch' })).toBeTruthy();
    await waitFor(() => {
      expect(within(grid).queryByRole('button', { name: 'Acme mill' })).toBeNull();
    });
  });

  it('shows records as a kanban board with a column per stage and a count', async () => {
    open(`/w/${WS}/o/crm.deal`);
    await screen.findByRole('grid', { name: 'Deals' });
    // A new view, chosen as a board in the panel under +.
    fireEvent.click(screen.getByRole('button', { name: 'Add view' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Pipeline' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Board' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));
    const board = await screen.findByRole('list', { name: 'Deals by Stage' });
    expect(api.calls.find((c) => c.name === 'views.save')?.input).toMatchObject({
      visibility: 'personal',
      props: { name: 'Pipeline', kind: 'kanban', groupBy: 'status' },
    });
    // Its tab shows the board's icon next to its name.
    expect(screen.getByRole('navigation', { name: 'Views' }).textContent).toContain('Pipeline');
    expect(
      within(board)
        .getAllByRole('listitem')
        .map((c) => c.getAttribute('aria-label')),
    ).toEqual(['Open', 'Qualified', 'Won']);
    const open_ = within(board).getByRole('listitem', { name: 'Open' });
    expect(await within(open_).findByRole('button', { name: 'Acme mill' })).toBeTruthy();
  });

  it('asks a calendar view for its dates, and says when there is no date to use', async () => {
    const m = metadata();
    const date = (key: string, label: string) => comp(`field:crm.deal.${key}`, 'field', { object: 'crm.deal', key, label, type: 'date' });
    api = new FakeApi({ ...m, components: [...m.components, date('starts', 'Starts'), date('ends', 'Ends')] });
    open(`/w/${WS}/o/crm.deal`);
    await screen.findByRole('grid', { name: 'Deals' });
    fireEvent.click(screen.getByRole('button', { name: 'Add view' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'By day' } });
    expect(screen.queryByLabelText('Starts on')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Calendar' }));
    expect(screen.getByLabelText('Starts on').textContent).toContain('Starts');
    expect(screen.getByLabelText('Ends on').textContent).toContain('The same day');
    fireEvent.click(screen.getByRole('radio', { name: 'Board' }));
    expect(screen.getByLabelText('Columns from').textContent).toContain('Stage');
    fireEvent.click(screen.getByRole('radio', { name: 'Calendar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'views.save')?.input).toMatchObject({ props: { kind: 'calendar', dateField: 'starts' } });
    });
  });

  it('does not save a calendar of records without a date', async () => {
    open(`/w/${WS}/o/crm.deal`);
    await screen.findByRole('grid', { name: 'Deals' });
    fireEvent.click(screen.getByRole('button', { name: 'Add view' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'By day' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Calendar' }));
    expect(screen.getByText(/Deals have no date field/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save view' }).hasAttribute('disabled')).toBe(true);
  });

  it('counts every view tab in one request, the open one with the filters on screen', async () => {
    api.personalViews = [
      {
        id: '0190f5a2-0000-7000-8000-0000000000f3',
        version: 1,
        props: { object: 'crm.deal', name: 'Won', kind: 'table', elements: [], filter: [{ field: 'status', op: 'in', value: ['won'] }] },
      },
    ];
    open(`/w/${WS}/o/crm.deal`);
    const tabs = await screen.findByRole('navigation', { name: 'Views' });
    const tabText = (): string[] =>
      within(tabs)
        .getAllByRole('button')
        .map((b) => b.textContent);
    await waitFor(() => {
      expect(tabText()).toContain('Wononly me, 0 records');
    });
    expect(tabText()).toContain('All deals, 1 record');
    // Every ask covers all the tabs at once: one before the saved views arrive, one after; never one per tab.
    const asks = api.calls.filter((c) => c.name === 'records.countEach').map((c) => c.input);
    expect(asks.length).toBeLessThanOrEqual(2);
    expect(asks.at(-1)).toEqual({ object: 'crm.deal', queries: [{}, { filter: [{ field: 'status', op: 'in', value: ['won'] }] }] });
  });

  it('edits a saved view’s name and kind from its tab’s menu', async () => {
    api.personalViews = [
      { id: '0190f5a2-0000-7000-8000-0000000000f2', version: 3, props: { object: 'crm.deal', name: 'Mine', kind: 'table', elements: [] } },
    ];
    open(`/w/${WS}/o/crm.deal`);
    const tabs = await screen.findByRole('navigation', { name: 'Views' });
    await within(tabs).findByText('Mine');
    fireEvent.pointerDown(within(tabs).getByRole('button', { name: 'More about the view Mine' }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit view' }));
    const name = await screen.findByLabelText('Name');
    expect((name as HTMLInputElement).value).toBe('Mine');
    fireEvent.change(name, { target: { value: 'My pipeline' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Board' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'views.save')?.input).toMatchObject({
        visibility: 'personal',
        id: '0190f5a2-0000-7000-8000-0000000000f2',
        version: 3,
        props: { name: 'My pipeline', kind: 'kanban', groupBy: 'status' },
      });
    });
  });

  it('offers Add on a related block unless the layout turns it off', async () => {
    const layout = (add?: boolean) =>
      comp('layout:crm.deal', 'layout', {
        name: 'Deal',
        template: 'standard',
        elements: [
          { id: 'tab', kind: 'tab', label: 'Follow-ups' },
          {
            id: 'follow',
            kind: 'block',
            parent: 'tab',
            block: 'related',
            object: 'crm.deal',
            via: 'parent',
            ...(add === false ? { add } : {}),
          },
        ],
      });
    const withLayout = (add?: boolean) => ({
      ...api.metadata,
      components: [
        ...api.metadata.components.map((c) =>
          c.id === 'object:crm.deal' ? { ...c, props: { ...c.props, layout: 'layout:crm.deal' } } : c,
        ),
        comp('field:crm.deal.parent', 'field', {
          object: 'crm.deal',
          key: 'parent',
          type: 'relation',
          label: 'Follows',
          target: 'crm.deal',
        }),
        layout(add),
      ],
    });
    const plain = api.metadata;
    api.metadata = withLayout();
    open(`/w/${WS}/o/crm.deal/0190f5a2-0000-7000-8000-0000000000a1`);
    expect(await screen.findByRole('button', { name: 'Add deal' })).toBeTruthy();
    cleanup();
    api.metadata = withLayout(false);
    open(`/w/${WS}/o/crm.deal/0190f5a2-0000-7000-8000-0000000000a1`);
    await screen.findByRole('heading', { name: 'Acme mill' });
    await screen.findByText('Follow-ups');
    expect(screen.queryByRole('button', { name: 'Add deal' })).toBeNull();
    api.metadata = plain;
  });

  it('sets which of its lines a record page shows, their columns and the totals under them', async () => {
    const part = (key: string, one: string, many: string): Component[] => [
      comp(`object:${key}`, 'object', { key, labelSingular: one, labelPlural: many }),
      comp(`field:${key}.deal`, 'field', { object: key, key: 'deal', type: 'relation', label: 'Deal', target: 'crm.deal', parent: true }),
      comp(`field:${key}.what`, 'field', { object: key, key: 'what', type: 'text', label: 'What' }),
      comp(`field:${key}.price`, 'field', { object: key, key: 'price', type: 'money', label: 'Price' }),
      comp(`field:${key}.cost`, 'field', { object: key, key: 'cost', type: 'money', label: 'Cost to us' }),
    ];
    api.metadata = {
      ...api.metadata,
      components: [...api.metadata.components, ...part('crm.hour', 'Hour', 'Hours'), ...part('crm.part', 'Part', 'Parts')],
    };
    open(`/w/${WS}/o/crm.deal/0190f5a2-0000-7000-8000-0000000000a1`);
    await screen.findByRole('heading', { name: 'Acme mill' });
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'More actions' }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit layout' }));
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Add block' }), { button: 0, ctrlKey: false });
    // Two kinds of lines: which one is asked.
    fireEvent.keyDown(await screen.findByRole('menuitem', { name: 'Line items' }), { key: 'ArrowRight' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hours' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Settings of Hours' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Parts' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Cost to us' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'What' }));
    // A table keeps one column.
    expect(screen.getByRole('checkbox', { name: 'Price' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save layout' }));
    await waitFor(() => {
      const saved = JSON.stringify(api.calls.map((c) => c.input));
      expect(saved).toContain('"block":"lines","object":"crm.part"');
      expect(saved).toContain('"columns":["price"]');
    });
  });

  it('adds a linked record over the page, which stays where it was', async () => {
    const paid = (key: string, type: string, more = {}): Component =>
      comp(`field:crm.payment.${key}`, 'field', { object: 'crm.payment', key, type, label: key, ...more });
    api.metadata = {
      ...api.metadata,
      components: [
        ...api.metadata.components,
        comp('object:crm.payment', 'object', { key: 'crm.payment', labelSingular: 'Payment', labelPlural: 'Payments' }),
        paid('deal', 'relation', { target: 'crm.deal' }),
        paid('remark', 'text'),
        comp('layout:crm.deal', 'layout', {
          name: 'Deal',
          template: 'standard',
          elements: [
            { id: 'tab', kind: 'tab', label: 'Money' },
            { id: 'paid', kind: 'block', parent: 'tab', block: 'related', object: 'crm.payment', via: 'deal' },
          ],
        }),
      ].map((c) => (c.id === 'object:crm.deal' ? { ...c, props: { ...c.props, layout: 'layout:crm.deal' } } : c)),
    };
    api.canCreate = ['crm.payment'];
    open(`/w/${WS}/o/crm.deal/0190f5a2-0000-7000-8000-0000000000a1`);
    fireEvent.click(await screen.findByRole('button', { name: 'Add payment' }));
    const form = within(await screen.findByRole('dialog', { name: 'New payment' }));
    fireEvent.change(form.getByLabelText('remark'), { target: { value: 'Half' } });
    fireEvent.click(form.getByRole('button', { name: 'Create payment' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'New payment' })).toBeNull();
    });
    expect(api.calls.find((c) => c.name === 'records.create')?.input).toMatchObject({
      object: 'crm.payment',
      values: { deal: '0190f5a2-0000-7000-8000-0000000000a1', remark: 'Half' },
    });
    expect(screen.getByRole('heading', { name: 'Acme mill' })).toBeTruthy();
  });

  it('undoes a delete from its notice, restoring the record at the version deleting gave it', async () => {
    open(`/w/${WS}/o/crm.deal/0190f5a2-0000-7000-8000-0000000000a1`);
    await screen.findByRole('heading', { name: 'Acme mill' });
    const more = await screen.findByRole('button', { name: 'More actions' });
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete deal' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete deal' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'records.restore')?.input).toEqual({
        object: 'crm.deal',
        id: '0190f5a2-0000-7000-8000-0000000000a1',
        version: 2,
      });
    });
    expect(await screen.findByText('Deal restored')).toBeTruthy();
    expect(api.records.map((r) => r.id)).toEqual(['0190f5a2-0000-7000-8000-0000000000a1']);
  });

  it('lists recently deleted records from the list menu and restores one', async () => {
    const first = api.records[0];
    if (!first) throw new Error('fixture missing');
    api.records = [];
    api.deleted = [{ record: { ...first, version: 2 }, deletedAt: '2026-12-23T09:30:00.000Z' }];
    open(`/w/${WS}/o/crm.deal`);
    const more = (await screen.findAllByRole('button', { name: 'More actions' }))[0];
    if (!more) throw new Error('menu missing');
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Recently deleted' }));
    const list = await screen.findByRole('list', { name: 'Deleted deals' });
    expect(within(list).getByText('Acme mill')).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: 'Restore Acme mill' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'records.restore')?.input).toMatchObject({ id: first.id, version: 2 });
    });
    expect(await screen.findByText('No deleted deals')).toBeTruthy();
    // Close the drawer: the list behind it has refreshed and shows the deal again.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    const grid = await screen.findByRole('grid', { name: 'Deals' });
    expect(await within(grid).findByRole('button', { name: 'Acme mill' })).toBeTruthy();
  });

  it('lets a role into records that are not in the menu, such as the lines of a deal', async () => {
    const m = metadata();
    const line = { key: 'crm.dealLine', labelSingular: 'Deal line', labelPlural: 'Deal lines', hidden: true };
    api = new FakeApi({ ...m, components: [...m.components, comp('object:crm.dealLine', 'object', line)] });
    open(`/w/${WS}/settings/roles`);
    fireEvent.click(await screen.findByRole('button', { name: 'New role' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Deal lines/ }));
    expect(screen.getByRole('switch', { name: 'Add, Deal lines' })).toBeTruthy();
  });

  it('hides a field from a role with its eye, and makes the key from the name', async () => {
    open(`/w/${WS}/settings/roles`);
    fireEvent.click(await screen.findByRole('button', { name: 'New role' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Front desk' } });
    fireEvent.click(screen.getByRole('button', { name: /^Deals/ }));
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'See, Deals' })).getByRole('radio', { name: 'All' }));
    const eye = screen.getByRole('switch', { name: 'Stage' });
    expect(eye.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(eye);
    expect(screen.getByRole('switch', { name: 'Stage' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('button', { name: /^Deals.*1\s?hidden/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save role' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'roles.define')?.input).toEqual({
        role: {
          key: 'front_desk',
          label: 'Front desk',
          description: '',
          grants: { capabilities: [], objects: { 'crm.deal': { read: 'all', hide: ['status'] } } },
        },
      });
    });
  });

  it('installs, upgrades and removes modules from Settings as checked changes', async () => {
    api.metadata = { ...api.metadata, modules: [{ key: 'crm', version: '1.0.0' }] };
    open(`/w/${WS}/settings/modules`);
    // The catalog shows a tile and a name; the rest is on the module's page.
    const installed = await screen.findByRole('list', { name: 'Installed modules' });
    expect(within(installed).getByRole('link', { name: 'CRM' })).toBeTruthy();
    const available = screen.getByRole('list', { name: 'Available modules' });
    expect(within(available).getByText('Books, invoices, bills and bank')).toBeTruthy();
    fireEvent.click(within(available).getByRole('link', { name: 'Accounting' }));
    expect(await screen.findByRole('heading', { name: 'Accounting', level: 1 })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).textContent).toContain('Modules');
    expect(screen.getByText('Double-entry bookkeeping.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'metadata.apply')?.input).toMatchObject({
        expectedVersion: 7,
        changeSet: { ops: [{ op: 'installModule', module: 'accounting', version: '0.2.0' }] },
      });
    });
    expect(await screen.findByText('Installed 0.2.0')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove module' }));
    await waitFor(() => {
      expect(api.calls.filter((c) => c.name === 'metadata.apply').at(-1)?.input).toMatchObject({
        expectedVersion: 8,
        changeSet: { ops: [{ op: 'uninstallModule', module: 'accounting' }] },
      });
    });
    expect(await screen.findByRole('button', { name: 'Install' })).toBeTruthy();
  });

  const pnlReport = () =>
    comp('report:crm.pnl', 'report', {
      name: 'Profit and loss',
      period: 'range',
      compare: 'previous',
      datasets: {
        monthly: {
          kind: 'groups',
          object: 'crm.deal',
          date: 'closeDate',
          dimensions: [{ id: 'month', field: 'closeDate', bucket: 'month' }],
          measures: [{ id: 'net', label: 'Net profit', op: 'sum', field: 'amount' }],
        },
        pl: {
          kind: 'statement',
          object: 'crm.deal',
          date: 'closeDate',
          sums: { amount: 'amount' },
          value: { add: ['amount'] },
          columns: [
            { id: 'current', label: 'This period', show: 'value' },
            { id: 'previous', label: 'Previous period', show: 'value', when: 'previous' },
          ],
          elements: [],
        },
      },
      elements: [
        { id: 'net', kind: 'kpi', dataset: 'monthly', measures: ['net'], options: { trend: true } },
        { id: 'trend', kind: 'bar', dataset: 'monthly', measures: ['net'], title: 'Net profit by month' },
        { id: 'pl', kind: 'statement', dataset: 'pl' },
      ],
    });

  it('pins a report to the sidebar, and runs it for the chosen period and comparison', async () => {
    api.metadata = { ...api.metadata, components: [...api.metadata.components, pnlReport()] };
    open(`/w/${WS}/o/crm.deal`);
    const nav = await screen.findByRole('navigation', { name: 'Workspace' });
    fireEvent.click(await within(nav).findByRole('link', { name: 'Reports' }));
    expect(within(nav).queryByRole('link', { name: 'Profit and loss' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Pin Profit and loss to sidebar' }));
    await waitFor(() => {
      expect(JSON.stringify(api.calls.find((c) => c.name === 'navigation.save')?.input)).toContain('"report":"report:crm.pnl"');
    });
    fireEvent.click(await screen.findByRole('link', { name: /Profit and loss/ }));
    const table = await screen.findByRole('table', { name: 'Statement' });
    expect(within(table).getByRole('link', { name: '4000 Sales' }).getAttribute('href')).toBe(`/w/${WS}/o/crm.deal/a1`);
    expect(within(table).getByText('Net profit')).toBeTruthy();
    expect(within(table).getByText(/-KES\s?38,465\.00|KES\s?-38,465\.00/)).toBeTruthy();
    // The KPI shows the total, compact.
    expect(within(screen.getByRole('region', { name: 'Net profit' })).getByText(/KES\s?-?39\.67K|-KES\s?39\.67K/)).toBeTruthy();
    const first = api.calls.find((c) => c.name === 'reports.run')?.input;
    expect(first).toMatchObject({ report: 'report:crm.pnl', compare: 'previous' });
    expect(String(first?.['from'])).toMatch(/^\d{4}-\d{2}-01$/);
    // Exact dates and the comparison are kept in the address and sent as asked.
    fireEvent.click(screen.getByRole('combobox', { name: 'Period' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Custom dates' }));
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-03-31' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Compare to' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Same period last year' }));
    await waitFor(() => {
      expect(api.calls.filter((c) => c.name === 'reports.run').at(-1)?.input).toMatchObject({
        from: '2026-01-01',
        to: '2026-03-31',
        compare: 'lastYear',
      });
    });
    // Edit stands beside the title; downloads, printing and the link are in the menu at its end.
    const actions = screen.getByRole('group', { name: 'Report actions' });
    expect(within(actions).getByRole('button', { name: 'Edit' })).toBeTruthy();
    fireEvent.pointerDown(within(actions).getByRole('button', { name: 'More report actions' }), { button: 0, ctrlKey: false });
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent)).toEqual([
      'Pin to sidebar',
      'Download for Excel (.xlsx)',
      'Download as CSV',
      'Print or save as PDF',
      'Copy link to this view',
    ]);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    // A chart can be read as its table.
    const chart = screen.getByRole('region', { name: 'Net profit by month' });
    fireEvent.click(within(chart).getByRole('radio', { name: 'Table' }));
    expect(within(chart).getByRole('table', { name: 'Net profit by month' })).toBeTruthy();
    // A link with dates opens on those dates, as shared.
    api.calls.length = 0;
    open(`/w/${WS}/r/crm.pnl?from=2025-01-01&to=2025-12-31`);
    await waitFor(() => {
      expect(api.calls.filter((c) => c.name === 'reports.run').at(-1)?.input).toMatchObject({ from: '2025-01-01', to: '2025-12-31' });
    });
  });

  it('edits a report in place: a block changes kind and width, previews live, and saves as one change', async () => {
    api.metadata = { ...api.metadata, components: [...api.metadata.components, pnlReport()] };
    open(`/w/${WS}/r/crm.pnl`);
    await screen.findByRole('table', { name: 'Statement' });
    fireEvent.click(within(screen.getByRole('group', { name: 'Report actions' })).getByRole('button', { name: /Edit/ }));
    expect(await screen.findByText('Editing report')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Select Net profit by month block' }));
    const panel = screen.getByRole('complementary', { name: 'Block settings' });
    // A heatmap needs two groupings, so it cannot be picked for this block.
    expect(
      within(panel)
        .getByRole('radio', { name: /Heatmap/ })
        .getAttribute('aria-disabled'),
    ).toBe('true');
    fireEvent.click(within(panel).getByRole('radio', { name: /Line/ }));
    fireEvent.mouseDown(within(panel).getByRole('tab', { name: 'Display' }));
    fireEvent.click(within(panel).getByRole('tab', { name: 'Display' }));
    fireEvent.click(await within(panel).findByRole('radio', { name: 'Full' }));
    await waitFor(() => {
      const props = api.calls.filter((c) => c.name === 'reports.preview').at(-1)?.input['props'] as
        { elements: { id: string; kind: string; width?: number }[] } | undefined;
      expect(props?.elements.find((b) => b.id === 'trend')).toMatchObject({ kind: 'line', width: 12 });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save report' }));
    await waitFor(() => {
      const saved = api.calls.find((c) => c.name === 'reports.save')?.input as
        { id: string; props: { name: string; elements: { id: string }[] } } | undefined;
      expect(saved?.id).toBe('report:crm.pnl');
      expect(saved?.props.name).toBe('Profit and loss');
      expect(saved?.props.elements.find((b) => b.id === 'trend')).toMatchObject({ kind: 'line', width: 12 });
    });
  });

  it('imports records from a CSV file: columns matched by heading, checked first, then saved', async () => {
    open(`/w/${WS}/o/crm.deal`);
    const more = (await screen.findAllByRole('button', { name: 'More actions' }))[0];
    if (!more) throw new Error('menu missing');
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Import from Excel or CSV' }));
    const file = new File(['Name,Amount,Notes\nAcme mill,1250,first\n,99,second\n'], 'deals.csv', { type: 'text/csv' });
    fireEvent.change(await screen.findByLabelText('Excel or CSV file'), { target: { files: [file] } });
    const columns = await screen.findByRole('table', { name: 'Columns' });
    expect(within(columns).getByRole('combobox', { name: 'Field for Name' }).textContent).toContain('Name');
    expect(within(columns).getByRole('combobox', { name: 'Field for Notes' }).textContent).toContain('Leave out');
    fireEvent.click(screen.getByRole('button', { name: 'Check rows' }));
    // Row 2 of the data is line 3 of the file.
    expect((await screen.findByRole('alert')).textContent).toContain('Row 3: Name is needed');
    expect(api.calls.find((c) => c.name === 'records.import')?.input).toMatchObject({
      object: 'crm.deal',
      check: true,
      currency: 'KES',
      rows: [
        { name: 'Acme mill', amount: '1250' },
        { name: '', amount: '99' },
      ],
    });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Import 2 rows' }).disabled).toBe(true);
  });

  it('creates a record with a retry-safe id, then moves it along its flow', async () => {
    open(`/w/${WS}/o/crm.deal`);
    fireEvent.click(await screen.findByRole('button', { name: 'New deal' }));
    const dialog = await screen.findByRole('dialog', { name: 'New deal' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create deal' }));
    expect(await within(dialog).findByText('Enter name')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Name/), { target: { value: 'Birch farm' } });
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '200' } });
    fireEvent.change(within(dialog).getByLabelText('Amount currency'), { target: { value: 'kes' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create deal' }));

    expect(await screen.findByRole('heading', { name: 'Birch farm' })).toBeTruthy();
    const created = api.calls.find((c) => c.name === 'records.create');
    expect(created?.input).toMatchObject({
      object: 'crm.deal',
      values: { name: 'Birch farm', amount: { amount: '200', currency: 'KES' } },
    });
    expect(created?.input['id']).toMatch(/^[0-9a-f-]{36}$/);

    const [thread] = await screen.findAllByRole('list', { name: 'Deal stages' });
    if (!thread) throw new Error('no stage list');
    expect(within(thread).getByText('Open').closest('li')?.getAttribute('aria-current')).toBe('step');
    expect(within(thread).getByText('Add an amount first')).toBeTruthy();
    const [qualify] = await screen.findAllByRole('button', { name: 'Qualify' });
    if (!qualify) throw new Error('no Qualify button');
    fireEvent.click(qualify);
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'records.transition')?.input).toMatchObject({
        object: 'crm.deal',
        event: 'qualify',
        field: 'status',
        version: 1,
      });
    });
    expect(await screen.findByText('Moved to Qualified')).toBeTruthy();
  });

  it('shows only actions you may take', async () => {
    api.capabilities = [];
    api.canCreate = [];
    open(`/w/${WS}/o/crm.deal`);
    await screen.findByRole('grid', { name: 'Deals' });
    expect(screen.queryByRole('button', { name: 'New deal' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Builder' })).toBeNull();
  });

  it('has no place for records your role does not open', async () => {
    api.capabilities = [];
    api.canCreate = [];
    api.closed = ['crm.deal'];
    open(`/w/${WS}/o/crm.deal`);
    expect(await screen.findByRole('link', { name: 'Approvals' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Deals' })).toBeNull();
    expect(screen.queryByRole('grid', { name: 'Deals' })).toBeNull();
  });

  it('changes a field where it is shown, at the version you read, and twice in a row', async () => {
    open(`/w/${WS}/o/crm.deal/0190f5a2-0000-7000-8000-0000000000a1`);
    // The heading is the name, and its button changes it.
    const heading = await screen.findByRole('heading', { name: 'Acme mill' });
    await waitFor(() => {
      expect(within(heading).queryByRole('button', { name: 'Acme mill' })).not.toBeNull();
    });
    fireEvent.click(within(heading).getByRole('button', { name: 'Acme mill' }));
    const input = await screen.findByRole('textbox', { name: 'Name' });
    fireEvent.change(input, { target: { value: 'Acme mills' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Acme mills' }));
    const again = await screen.findByRole('textbox', { name: 'Name' });
    fireEvent.change(again, { target: { value: 'Acme mills Ltd' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    await screen.findByRole('heading', { name: 'Acme mills Ltd' });
    const updates = api.calls.filter((c) => c.name === 'records.update').map((c) => c.input);
    expect(updates).toMatchObject([
      { object: 'crm.deal', version: 1, values: { name: 'Acme mills' } },
      { object: 'crm.deal', version: 2, values: { name: 'Acme mills Ltd' } },
    ]);
  });

  it('offers no changes on a record you may only read', async () => {
    api.recordRights = { update: false, delete: false };
    open(`/w/${WS}/o/crm.deal/0190f5a2-0000-7000-8000-0000000000a1`);
    await screen.findByRole('heading', { name: 'Acme mill' });
    await waitFor(() => {
      expect(api.calls.some((c) => c.name === 'records.access')).toBe(true);
    });
    expect(within(screen.getByRole('heading', { name: 'Acme mill' })).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: /Change it$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Qualify' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  });

  it('adds a field in the builder as a checked change at the version you saw', async () => {
    open(`/w/${WS}/builder/crm.deal`);
    // The builder page loads on demand; a slow machine needs longer than the default second.
    fireEvent.click(await screen.findByRole('button', { name: 'New field' }, { timeout: 5000 }));
    const dialog = await screen.findByRole('dialog', { name: 'New field' });
    fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'Close date' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add field' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'metadata.apply')?.input).toEqual({
        expectedVersion: 7,
        changeSet: {
          title: 'Add field Close date',
          source: 'user',
          ops: [
            {
              op: 'upsertEntry',
              entry: {
                op: 'define',
                id: 'field:crm.deal.closeDate',
                type: 'field',
                props: { key: 'closeDate', type: 'text', label: 'Close date', required: false, hidden: false, object: 'crm.deal' },
              },
            },
          ],
        },
      });
    });
  });

  it('builds a workflow on the canvas and publishes it as a checked change', async () => {
    open(`/w/${WS}/workflows/new`);
    fireEvent.change(await screen.findByLabelText('Workflow name'), { target: { value: 'Welcome deals' } });
    fireEvent.click(screen.getByRole('button', { name: /Create a deal/ }));
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'metadata.apply')?.input).toEqual({
        expectedVersion: 7,
        changeSet: {
          title: 'Add workflow Welcome deals',
          source: 'user',
          ops: [
            {
              op: 'upsertEntry',
              entry: {
                op: 'define',
                id: 'workflow:custom.welcomeDeals',
                type: 'workflow',
                props: {
                  name: 'Welcome deals',
                  trigger: { type: 'manual' },
                  steps: [{ id: 'create', type: 'recordCreate', object: 'crm.deal', values: { name: 'Hello' } }],
                  enabled: true,
                },
              },
            },
          ],
        },
      });
    });
  });

  it('opens the command menu with Ctrl+K and goes where you pick', async () => {
    open(`/w/${WS}/o/crm.deal`);
    await screen.findByRole('heading', { name: 'Deals', level: 1 });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const box = await screen.findByRole('combobox', { name: 'Find a record, a page or an action' });
    fireEvent.change(box, { target: { value: 'settings' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByRole('navigation', { name: 'Settings' })).toBeTruthy();
  });

  it('builds with AI in the studio: questions, a checked draft, then apply on the workspace as it is', async () => {
    open(`/w/${WS}/compose`);
    expect(await screen.findByRole('heading', { name: 'Build with AI', level: 1 })).toBeTruthy();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Describe the change' }), {
      target: { value: 'We rent out flats and track leases.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Draft my setup' }));
    const answer = await screen.findByDisplayValue('Yes, one month');
    fireEvent.change(answer, { target: { value: 'No deposit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Draft my setup' }));
    expect(await screen.findByRole('region', { name: 'Lease' })).toBeTruthy();
    expect(api.calls.find((c) => c.name === 'composer.draft')?.input).toEqual({
      description: 'We rent out flats and track leases.',
      answers: [{ question: 'Do you take a deposit?', answer: 'No deposit' }],
    });
    await screen.findByText(/Checked: nothing clashes/);
    fireEvent.click(screen.getByRole('button', { name: 'Apply change' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'composer.apply')?.input).toMatchObject({ expectedVersion: 7, modules: [] });
    });
    // Build with AI is not onboarding: nothing about setup steps is confirmed.
    expect(api.calls.some((c) => c.name === 'setup.confirm')).toBe(false);
  });

  describe('settings', () => {
    it('saves business details when you leave a field, and picks a colour preset', async () => {
      open(`/w/${WS}/settings/general`);
      const legal = await screen.findByLabelText('Legal name');
      fireEvent.change(legal, { target: { value: 'Kilimo Traders Limited' } });
      fireEvent.blur(legal);
      await waitFor(() => {
        expect(api.calls.find((c) => c.name === 'workspace.update')?.input).toEqual({ business: { legalName: 'Kilimo Traders Limited' } });
      });
      // Presets show their own colours, and choosing one saves it.
      cleanup();
      open(`/w/${WS}/settings/branding`);
      const presets = await screen.findByRole('list', { name: 'Colour presets' });
      fireEvent.click(within(presets).getByRole('button', { name: /Colour-blind safe/ }));
      await waitFor(() => {
        expect(api.calls.filter((c) => c.name === 'workspace.update').at(-1)?.input).toEqual({
          branding: { palette: { preset: 'colourBlindSafe' } },
        });
      });
    });

    it('applies your own formats and theme, leaving the workspace’s for everyone else', async () => {
      open(`/w/${WS}/profile`);
      fireEvent.click(await screen.findByRole('radio', { name: 'Dark' }));
      await waitFor(() => {
        expect(document.documentElement.dataset['theme']).toBe('dark');
      });
      expect(displayFormats().dateFormat).toBe('DD/MM/YYYY');
      api.prefs = { theme: 'dark', quiet: [], dateFormat: 'MM/DD/YYYY' };
      fireEvent.click(screen.getByRole('radio', { name: 'Match my device' }));
      await waitFor(() => {
        expect(api.calls.filter((c) => c.name === 'me.setPreferences').map((c) => c.input)).toEqual([
          { theme: 'dark' },
          { theme: 'system' },
        ]);
      });
      delete document.documentElement.dataset['theme'];
    });

    it('shows each currency’s rate and where it came from, and takes a typed rate', async () => {
      open(`/w/${WS}/settings/currencies`);
      const table = await screen.findByRole('table', { name: 'Rates' });
      expect(await within(table).findByText('US Dollar')).toBeTruthy();
      expect(within(table).getByText('129.5')).toBeTruthy();
      fireEvent.click(within(table).getByRole('button', { name: 'Set the USD rate' }));
      const box = await screen.findByLabelText('1 USD in KES');
      fireEvent.change(box, { target: { value: '130' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save rate' }));
      await waitFor(() => {
        expect(api.calls.find((c) => c.name === 'rates.set')?.input).toMatchObject({ from: 'USD', to: 'KES', rate: '130' });
      });
    });

    it('changes a module’s settings, previewing a numbering pattern', async () => {
      api.metadata = { ...api.metadata, modules: [...api.metadata.modules, { key: 'accounting', version: '0.2.0' }] };
      open(`/w/${WS}/settings/module-accounting`);
      expect(await screen.findByText(`Next looks like INV-${String(new Date().getFullYear())}-0001`)).toBeTruthy();
      const terms = screen.getByLabelText('Default payment terms (days)');
      fireEvent.change(terms, { target: { value: '45' } });
      fireEvent.blur(terms);
      await waitFor(() => {
        expect(api.calls.find((c) => c.name === 'settings.set')?.input).toEqual({
          module: 'accounting',
          setting: 'defaultTerms',
          value: '45',
        });
      });
    });

    it('draws a block in its own colours, and pinned values in theirs', async () => {
      const report = pnlReport();
      const els = (report.props['elements'] as Record<string, unknown>[]).map((e) =>
        e['id'] === 'trend' ? { ...e, colors: ['#d55e00'] } : e,
      );
      api.metadata = {
        ...api.metadata,
        components: [...api.metadata.components, { ...report, props: { ...report.props, elements: els } }],
      };
      open(`/w/${WS}/r/crm.pnl`);
      const block = await screen.findByRole('region', { name: 'Net profit by month' }, { timeout: 4000 });
      expect(block.style.getPropertyValue('--ew-chart1')).toBe('#d55e00');
    });
  });

  describe('notices and the end of a workspace (ADR 0034)', () => {
    it('shows a notice from EpochWeave until it is closed, and remembers that', async () => {
      api.announcements = [
        {
          id: 'n1',
          title: 'Planned maintenance',
          body: 'Saturday 02:00 to 03:00.',
          tone: 'attention',
          startsAt: '2026-12-20T00:00:00Z',
          endsAt: null,
        },
      ];
      open(`/w/${WS}/o/crm.deal`);
      expect(await screen.findByText('Planned maintenance')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Close the notice: Planned maintenance' }));
      await waitFor(() => {
        expect(screen.queryByText('Planned maintenance')).toBeNull();
      });
      expect(JSON.parse(window.localStorage.getItem('ew.dismissed-announcements') ?? '[]')).toEqual(['n1']);
    });

    it('lets an owner export, delete after typing the name, see the date everywhere, and keep the workspace', async () => {
      api.auth['me'] = () => ({
        user: { id: 'u1', email: 'amina@shop.test', displayName: 'Amina Otieno' },
        workspaces: [{ tenantId: WS, workspaceName: 'Acme', role: 'owner' }],
      });
      open(`/w/${WS}/settings/data`);
      fireEvent.click(await screen.findByRole('button', { name: 'Export data' }));
      await waitFor(() => {
        expect(api.calls.some((c) => c.name === 'export')).toBe(true);
      });
      fireEvent.click(screen.getByRole('button', { name: 'Delete workspace…' }));
      const dialog = await screen.findByRole('dialog');
      const confirm = within(dialog).getByRole('button', { name: 'Delete in 30 days' });
      expect((confirm as HTMLButtonElement).disabled).toBe(true);
      const name = (await screen.findByRole('dialog')).querySelector('h2')?.textContent?.replace(/^Delete (.*)\?$/, '$1') ?? '';
      fireEvent.change(within(dialog).getByLabelText(`Type ${name} to confirm`), { target: { value: name } });
      fireEvent.click(confirm);
      expect(await screen.findByRole('button', { name: 'Keep this workspace' })).toBeTruthy();
      expect(await screen.findByText(/^This workspace will be deleted on .*, with everything in it\.$/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Keep this workspace' }));
      await waitFor(() => {
        expect(screen.queryByRole('button', { name: 'Keep this workspace' })).toBeNull();
      });
    });
  });

  describe('account security', () => {
    it('asks for a code after the password when two-factor sign-in is on', async () => {
      window.localStorage.clear();
      api.auth['sign-in'] = () => ({ mfaRequired: true, challenge: 'challenge-token-0123456789' });
      api.auth['sign-in/mfa'] = () => ({
        expiresAt: '2999-01-01T00:00:00Z',
        user: { id: 'u1', email: 'amina@shop.test', displayName: 'Amina' },
      });
      open('/sign-in?next=/w/' + WS + '/profile');
      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'amina@shop.test' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a long and memorable passphrase' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      const code = await screen.findByLabelText('Code');
      expect(screen.getByRole('heading', { name: 'Enter your code' })).toBeTruthy();
      fireEvent.change(code, { target: { value: '123456' } });
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await waitFor(() => {
        expect(api.calls.find((c) => c.name === 'auth:sign-in/mfa')?.input).toEqual({
          challenge: 'challenge-token-0123456789',
          code: '123456',
        });
      });
      await waitFor(() => {
        expect(JSON.parse(window.localStorage.getItem('ew.session') ?? '{}')).toEqual({ expiresAt: '2999-01-01T00:00:00Z' });
      });
    });

    it('offers each sign-on provider and a way to reset a forgotten password', async () => {
      window.localStorage.clear();
      api.auth['oidc/providers'] = () => ({ providers: [{ id: 'acme', name: 'Acme ID' }] });
      open('/sign-in');
      expect(await screen.findByRole('button', { name: 'Continue with Acme ID' })).toBeTruthy();
      fireEvent.click(screen.getByRole('link', { name: 'Forgot your password?' }));
      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'amina@shop.test' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send the link' }));
      expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
      expect(api.calls.find((c) => c.name === 'auth:password-reset/request')?.input).toEqual({ email: 'amina@shop.test' });
    });

    it('sets a new password from the emailed link, reading the token from the fragment', async () => {
      window.localStorage.clear();
      window.history.replaceState(null, '', '/reset-password#token=reset-token-0123456789abcdef');
      open('/reset-password');
      fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'a fresh long passphrase' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save the password' }));
      await waitFor(() => {
        expect(api.calls.find((c) => c.name === 'auth:password-reset/complete')?.input).toEqual({
          token: 'reset-token-0123456789abcdef',
          password: 'a fresh long passphrase',
        });
      });
      expect(await screen.findByText('Your new password is saved. Sign in with it.')).toBeTruthy();
      expect(window.location.hash).toBe('');
    });

    it('profile: lists devices, signs one out, and turns on two-factor sign-in with recovery codes', async () => {
      api.auth['mfa/setup'] = () => ({
        secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
        uri: 'otpauth://totp/EpochWeave:amina%40shop.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      });
      api.auth['mfa/enable'] = () => ({ recoveryCodes: ['abcde-fghjk', 'mnpqr-stuvw'] });
      open(`/w/${WS}/profile`);
      const devices = await screen.findByRole('region', { name: "Where you're signed in" });
      expect(await within(devices).findByText('Chrome on macOS')).toBeTruthy();
      expect(within(devices).getByText('This device')).toBeTruthy();
      fireEvent.click(within(devices).getByRole('button', { name: 'Sign out Safari on iPhone or iPad' }));
      await waitFor(() => {
        expect(api.calls.some((c) => c.name === 'auth:sessions/s2/end')).toBe(true);
      });

      fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
      expect(await screen.findByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Code'), { target: { value: '12 34 56' } });
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Turn on' }));
      const codes = await screen.findByRole('list', { name: 'Recovery codes' });
      expect(
        within(codes)
          .getAllByRole('listitem')
          .map((li) => li.textContent),
      ).toEqual(['abcde-fghjk', 'mnpqr-stuvw']);
      expect(api.calls.find((c) => c.name === 'auth:mfa/enable')?.input).toEqual({ code: '123456' });
    });
  });

  describe('sandboxes', () => {
    it('makes a sandbox, previews its changes and promotes them', async () => {
      open(`/w/${WS}/settings/sandboxes`);
      fireEvent.click(await screen.findByRole('button', { name: 'New sandbox' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Price list trial' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create sandbox' }));
      await waitFor(() => {
        expect(api.calls.find((c) => c.name === 'sandboxes.create')?.input).toEqual({ name: 'Price list trial', copyRecords: true });
      });
      expect(await screen.findByText('Price list trial')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe('/w/sbx-1');

      api.sandboxPreview = {
        ops: [{ op: 'upsertEntry', entry: { op: 'define', id: 'field:custom.item.price', type: 'field', props: { label: 'Price' } } }],
        conflicts: [],
        report: { ok: true, destructive: [], issues: [] },
      };
      fireEvent.click(screen.getByRole('button', { name: 'Promote' }));
      const changes = await screen.findByRole('list', { name: 'Changes' });
      expect(changes.textContent).toBe('Add or change Field custom.item.price (Price)');
      fireEvent.click(screen.getByRole('button', { name: 'Promote 1 change' }));
      await waitFor(() => {
        expect(api.calls.find((c) => c.name === 'sandboxes.promote')?.input).toEqual({ sandbox: 'sbx-1', approveDestructive: false });
      });
    });

    it('shows conflicts instead of promoting', async () => {
      api.sandboxes = [
        {
          id: 'sbx-2',
          name: 'Old trial',
          createdAt: '2026-12-20T08:00:00Z',
          createdBy: { id: 'u1', name: 'Amina' },
          copiedRecords: false,
          promotedAt: null,
        },
      ];
      api.sandboxPreview = {
        ops: [],
        conflicts: ['field:custom.item.qty also changed in the workspace since the sandbox was made'],
        report: null,
      };
      open(`/w/${WS}/settings/sandboxes`);
      fireEvent.click(await screen.findByRole('button', { name: 'Promote' }));
      expect(await screen.findByText('field:custom.item.qty also changed in the workspace since the sandbox was made')).toBeTruthy();
      expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Promote' }).hasAttribute('disabled')).toBe(true);
    });

    it('in a sandbox, every page says so and links back', async () => {
      api.sandboxOf = { sourceId: 'real-ws', sourceName: 'Duka' };
      open(`/w/${WS}/settings`);
      const note = await screen.findByRole('note');
      expect(note.textContent).toContain('Sandbox of Duka');
      expect(within(note).getByRole('link', { name: 'Back to Duka' }).getAttribute('href')).toBe('/w/real-ws');
      expect(screen.queryByRole('link', { name: /Sandboxes/ })).toBeNull();
    });
  });

  describe('publishing', () => {
    const version = (status: string) => ({
      key: 'acme-notes',
      version: '1.0.0',
      name: 'Acme Notes',
      publisher: 'Acme Tools',
      status,
      digest: `sha256:${'a'.repeat(64)}`,
      uploadedAt: '2026-12-24T10:00:00Z',
      reviewedAt: null,
      reason: null,
      report: { ok: true, issues: [] },
      permissions: { objects: ['acmenotes.note'], changes: [], extensions: [], requires: [], listens: [], publishes: [] },
    });

    it('a publisher adds a public key and gets a token shown once', async () => {
      api.registry['me'] = () => ({
        publishers: [{ id: 'p1', name: 'Acme Tools', verified: false, keys: [], members: [] }],
      });
      api.registry['versions/mine'] = () => ({ versions: [{ ...version('rejected'), reason: 'Fix the summary' }] });
      api.registry['publishers/p1/keys'] = () => ({ keyId: '0123456789abcdef' });
      api.registry['publishers/p1/tokens'] = () => ({ token: 'ewp_secret_token_value' });
      open(`/w/${WS}/publishing`);
      expect(await screen.findByText('Reason: Fix the summary')).toBeTruthy();
      fireEvent.mouseDown(screen.getByRole('tab', { name: 'Keys and tokens' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Keys and tokens' }));
      fireEvent.change(await screen.findByLabelText('Add a public key'), {
        target: { value: '-----BEGIN PUBLIC KEY-----\nMCow\n-----END PUBLIC KEY-----' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add key' }));
      await waitFor(() => {
        expect(api.calls.some((c) => c.name === 'registry:publishers/p1/keys')).toBe(true);
      });
      fireEvent.click(screen.getByRole('button', { name: 'New publishing token' }));
      expect(await screen.findByText('ewp_secret_token_value')).toBeTruthy();
    });

    it('people who do not publish are told it is by invitation', async () => {
      api.registry['me'] = () => ({ publishers: [] });
      open(`/w/${WS}/publishing`);
      expect(await screen.findByText("You don't publish modules yet")).toBeTruthy();
    });
  });

  describe('support access', () => {
    it('the owner gives EpochWeave support access after confirming, and sees what staff did', async () => {
      api.supportRequests = [
        {
          id: 'g1',
          staffName: 'Wanjiru',
          reason: 'Invoices do not post',
          hours: 24,
          status: 'requested',
          requestedAt: '2026-12-23T09:00:00Z',
        },
      ];
      api.supportActivity = [
        { at: '2026-12-23T09:00:00Z', staffName: 'Wanjiru', action: 'support.request', reason: 'Invoices do not post' },
      ];
      open(`/w/${WS}/settings/support`);
      expect(await screen.findByText('Wanjiru asks for 24 hours')).toBeTruthy();
      expect(screen.getByText('Wanjiru: Asked to look at the setup')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Give access' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/not your records/)).toBeTruthy();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Give access' }));
      await waitFor(() => {
        expect(api.calls.find((c) => c.name === 'support.decide')?.input).toEqual({ request: 'g1', approve: true });
      });
      fireEvent.click(await screen.findByRole('button', { name: 'End access' }));
      await waitFor(() => {
        expect(api.calls.some((c) => c.name === 'support.end')).toBe(true);
      });
    });
  });

  describe('a suspended workspace', () => {
    it('says so and who to contact, instead of an error', async () => {
      api.suspended = 'EpochWeave suspended this workspace. Its data is safe; contact support@epochweave.com to restore it.';
      open(`/w/${WS}`);
      expect(await screen.findByRole('heading', { name: 'This workspace is suspended' })).toBeTruthy();
      expect(screen.getByText(/contact support@epochweave.com/)).toBeTruthy();
    });
  });

  describe('marketplace', () => {
    const notes = {
      key: 'acme-notes',
      name: 'Acme Notes',
      description: 'Notes with a word count.',
      summary: 'Notes for the team',
      tier: 'partner',
      publisher: 'Acme Tools',
      label: 'community',
      categories: ['tools'],
      permissions: {
        objects: ['acmenotes.note'],
        changes: ['layout:crm.deal'],
        extensions: [],
        requires: ['crm'],
        listens: [],
        publishes: [],
      },
      withdrawn: {},
      latest: '1.1.0',
      versions: ['1.1.0', '1.0.0'],
      requires: { crm: '^1.0.0' },
    };

    it('finds modules by words and category, labelling community ones', async () => {
      api.marketplace = [notes];
      open(`/w/${WS}/settings/modules`);
      const tile = await screen.findByRole('link', { name: 'Acme Notes' });
      expect(within(tile).getByText('Community')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
      expect(screen.queryByRole('link', { name: 'CRM' })).toBeNull();
      expect(screen.getByRole('link', { name: 'Acme Notes' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'All' }));
      fireEvent.change(screen.getByLabelText('Find a module'), { target: { value: 'deals' } });
      expect(screen.getByRole('link', { name: 'CRM' })).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'Acme Notes' })).toBeNull();
      fireEvent.change(screen.getByLabelText('Find a module'), { target: { value: 'nothing like it' } });
      expect(screen.getByText('No module matches')).toBeTruthy();
    });

    it('a marketplace module’s page says what it may do before you install it', async () => {
      api.marketplace = [notes];
      open(`/w/${WS}/settings/module-acmenotes`);
      const list = await screen.findByRole('list', { name: 'What it may do' });
      expect(
        within(list)
          .getAllByRole('listitem')
          .map((li) => li.textContent),
      ).toEqual(['Adds acmenotes.note', 'Changes other modules: layout:crm.deal', 'Needs crm']);
      expect(screen.getByRole('button', { name: 'Install' })).toBeTruthy();
    });

    it('a workspace with a withdrawn version is told why, and offered the upgrade', async () => {
      api.marketplace = [{ ...notes, withdrawn: { '1.0.0': 'Loses notes when the title is long' } }];
      api.metadata = { ...api.metadata, modules: [...api.metadata.modules, { key: 'acme-notes', version: '1.0.0' }] };
      open(`/w/${WS}/settings/module-acmenotes`);
      expect((await screen.findByRole('alert')).textContent).toContain(
        'Version 1.0.0 was withdrawn from the marketplace: Loses notes when the title is long.',
      );
      expect(screen.getByRole('button', { name: 'Upgrade to 1.1.0' })).toBeTruthy();
    });
  });
});
