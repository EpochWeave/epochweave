/** The sidebar on the screen: it folds and stays so, groups fold for you alone, and editing it is for the workspace. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const comp = (module: string, id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: `module:${module}`,
  propSources: {},
});
const object = (module: string, key: string, labelPlural: string): Component[] => [
  comp(module, `object:${module}.${key}`, 'object', { key: `${module}.${key}`, labelSingular: key, labelPlural, titleField: 'name' }),
  comp(module, `field:${module}.${key}.name`, 'field', { object: `${module}.${key}`, key: 'name', type: 'text', label: 'Name' }),
];
const REPORT = {
  name: 'Sales',
  datasets: {
    sales: { kind: 'groups', object: 'crm.deal', dimensions: [], measures: [{ id: 'count', label: 'Deals', op: 'count' }] },
  },
  elements: [{ id: 'count', kind: 'kpi', dataset: 'sales', measures: ['count'] }],
};

let api: FakeApi;
const open = (at = 'o/crm.deal'): void => {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/${at}`] })} />
    </Providers>,
  );
};
const nav = (): Promise<HTMLElement> => screen.findByRole('navigation', { name: 'Workspace' });
const menuOf = async (name: string | RegExp): Promise<HTMLElement> => {
  fireEvent.pointerDown(await screen.findByRole('button', { name }), { button: 0, ctrlKey: false });
  return screen.findByRole('menu');
};

beforeEach(() => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
  window.localStorage.setItem('ew.sidebar', 'open');
  api = new FakeApi({
    version: 1,
    modules: [
      { key: 'crm', version: '1.0.0' },
      { key: 'stock', version: '1.0.0' },
    ],
    components: [...object('crm', 'deal', 'Deals'), ...object('stock', 'item', 'Items'), comp('crm', 'report:crm.sales', 'report', REPORT)],
    tenantEntries: [],
  });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('folding the sidebar', () => {
  it('folds to icons that keep their names, by its button or Ctrl B, and is the same next time', async () => {
    open();
    const side = await nav();
    fireEvent.click(within(side).getByRole('button', { name: 'Fold the sidebar', expanded: true }));
    expect(within(side).getByRole('button', { name: 'Open the sidebar', expanded: false })).toBeTruthy();
    expect(within(side).getByRole('link', { name: 'Deals' })).toBeTruthy();
    cleanup();
    open();
    expect(within(await nav()).getByRole('button', { name: 'Open the sidebar' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(within(await nav()).getByRole('button', { name: 'Fold the sidebar' })).toBeTruthy();
  });

  it('folds a group and keeps the page you are on in sight', async () => {
    open();
    const side = await nav();
    fireEvent.click(within(side).getByRole('button', { name: /^Stock/, expanded: true }));
    expect(within(side).queryByRole('link', { name: 'Items' })).toBeNull();
    fireEvent.click(within(side).getByRole('button', { name: /^Crm/i, expanded: true }));
    expect(within(side).getByRole('link', { name: 'Deals', current: 'page' })).toBeTruthy();
    cleanup();
    open();
    expect(within(await nav()).getByRole('button', { name: /^Stock/, expanded: false })).toBeTruthy();
  });
});

describe('editing the sidebar', () => {
  it('makes a group for the workspace; built-in entries can be moved and hidden but not renamed or removed', async () => {
    open();
    fireEvent.click(within(await menuOf(/workspace menu$/)).getByRole('menuitem', { name: 'Edit sidebar' }));
    const builtIn = await menuOf('More about Deals');
    expect(within(builtIn).queryByRole('menuitem', { name: 'Take out of the sidebar' })).toBeNull();
    fireEvent.keyDown(builtIn, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Rename Deals' })).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'New group' }));
    expect(screen.getByRole('button', { name: 'Rename New group' })).toBeTruthy();
    const custom = await menuOf('More about New group');
    expect(within(custom).getByRole('menuitem', { name: 'Remove group, keep its entries' })).toBeTruthy();
    fireEvent.keyDown(custom, { key: 'Escape' });

    fireEvent.click(await screen.findByRole('button', { name: 'Save sidebar' }));
    await waitFor(() => {
      expect(api.calls.some((c) => c.name === 'navigation.save')).toBe(true);
    });
    const saved = JSON.stringify(api.calls.find((c) => c.name === 'navigation.save')?.input);
    expect(saved).toContain('"label":"New group"');
    expect(saved).not.toContain('"label":"Deals"');
  });

  it('makes a new record from its row, and keeps what sets the workspace up apart', async () => {
    open();
    const side = await nav();
    expect(within(side).getByRole('link', { name: 'New deal' }).getAttribute('href')).toBe(`/w/${WS}/o/crm.deal?new=1`);
    expect(within(side).getByRole('group', { name: 'Crm' }).querySelector('a[href$="/reports"]')).toBeNull();
    expect(within(side).getByRole('link', { name: 'Settings' })).toBeTruthy();
    expect(within(side).queryByRole('link', { name: 'Builder' })).toBeNull();
  });

  it('keeps the Builder in Settings, also at its old address and on an object', async () => {
    open('builder');
    expect(await screen.findByRole('heading', { name: 'Objects', level: 1 })).toBeTruthy();
    const pages = screen.getByRole('navigation', { name: 'Settings' });
    expect(within(pages).getByRole('link', { name: 'Version history' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Build with AI' })).toBeTruthy();
    fireEvent.click(await within(screen.getByRole('table', { name: 'Objects' })).findByRole('link', { name: 'Deals' }));
    expect(within(await nav()).getByRole('link', { name: 'Settings', current: 'page' })).toBeTruthy();
  });

  it('gives an entry another icon, and adds what the sidebar leaves out', async () => {
    open();
    fireEvent.click(within(await menuOf(/workspace menu$/)).getByRole('menuitem', { name: 'Edit sidebar' }));
    fireEvent.click(within(await menuOf('More about Deals')).getByRole('menuitem', { name: 'Change icon' }));
    const icons = await screen.findByRole('dialog', { name: 'Icon of Deals' });
    fireEvent.change(within(icons).getByRole('combobox'), { target: { value: 'lorry' } });
    fireEvent.click(await within(icons).findByRole('option', { name: 'truck' }));

    fireEvent.click(within(await menuOf('Add')).getByRole('menuitem', { name: 'Sales' }));
    expect(within(await menuOf('More about Sales')).getByRole('menuitem', { name: 'Take out of the sidebar' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Save sidebar' }));
    await waitFor(() => {
      const saved = JSON.stringify(api.calls.find((c) => c.name === 'navigation.save')?.input);
      expect(saved).toMatch(/"object":"crm.deal"[^}]*"icon":"truck"/);
      expect(saved).toContain('"report":"report:crm.sales"');
    });
  });

  it('starts at a group from its own menu: its name ready to change, or a link that lands in it', async () => {
    open();
    fireEvent.click(within(await menuOf('More about Stock')).getByRole('menuitem', { name: 'Rename group' }));
    const name = await screen.findByRole('textbox', { name: 'New name for Stock' });
    fireEvent.change(name, { target: { value: 'Yard' } });
    fireEvent.blur(name);
    fireEvent.click(await screen.findByRole('button', { name: 'Save sidebar' }));
    await waitFor(() => {
      expect(JSON.stringify(api.calls.find((c) => c.name === 'navigation.save')?.input)).toContain('"label":"Yard"');
    });

    cleanup();
    api.calls.length = 0;
    open();
    fireEvent.click(within(await menuOf('More about Crm')).getByRole('menuitem', { name: 'Add link' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a link' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Price list' } });
    fireEvent.change(within(dialog).getByDisplayValue('https://'), { target: { value: 'https://example.com/prices' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add link' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save sidebar' }));
    await waitFor(() => {
      expect(JSON.stringify(api.calls.find((c) => c.name === 'navigation.save')?.input)).toMatch(
        /"label":"Price list"[^}]*"parent":"m_crm"/,
      );
    });
  });

  it('stays closed while a report is edited, and leaving the report ends that edit', async () => {
    open('r/crm.sales');
    fireEvent.click(await screen.findByRole('button', { name: /^Edit/ }));
    expect(await screen.findByRole('button', { name: 'Save report' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Your entries' })).toBeNull();
    fireEvent.click(within(await nav()).getByRole('link', { name: 'Items' }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Edit mode' })).toBeNull();
    });
  });

  it('is not offered to people who may not change it', async () => {
    api.capabilities = [];
    open();
    await nav();
    expect(screen.queryByRole('button', { name: /workspace menu$/ })).toBeNull();
  });
});

describe('workflows and their runs', () => {
  beforeEach(() => {
    api.runs = [
      {
        id: 'run-1',
        workflow: 'workflow:crm.welcome',
        status: 'completed',
        trigger: { type: 'manual' },
        startedBy: { id: 'u1', name: 'Amina' },
        startedAt: '2026-12-01T08:00:00Z',
      },
    ];
  });

  it('are one entry with a tab each for whoever may change them, and old addresses still work', async () => {
    open('runs');
    expect(await screen.findByRole('tab', { name: 'Runs', selected: true })).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'crm.welcome' })).toBeTruthy();
    expect(within(await nav()).getByRole('link', { name: 'Workflows', current: 'page' })).toBeTruthy();
    cleanup();
    open('builder/~/workflows');
    expect(await screen.findByRole('tab', { name: 'All workflows', selected: true })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'New workflow' })).toBeTruthy();
  });

  it('show others only the runs, without links to an editor they cannot open', async () => {
    api.capabilities = [];
    open('workflows');
    expect(await screen.findByText('crm.welcome')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'crm.welcome' })).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(within(await nav()).getByRole('link', { name: 'Workflow runs' })).toBeTruthy();
  });
});
