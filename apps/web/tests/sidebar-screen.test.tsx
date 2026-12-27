/** The sidebar on the screen: it folds and stays so, groups fold for you alone, and editing it is for the workspace. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component } from '../src/domain/metadata';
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

let api: FakeApi;
const open = (): void => {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/o/crm.deal`] })} />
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
    components: [...object('crm', 'deal', 'Deals'), ...object('stock', 'item', 'Items')],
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
    expect(within(builtIn).queryByRole('menuitem', { name: 'Remove' })).toBeNull();
    expect(within(builtIn).queryByRole('menuitem', { name: 'Icon' })).toBeNull();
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

  it('is not offered to people who may not change it', async () => {
    api.capabilities = [];
    open();
    await nav();
    expect(screen.queryByRole('button', { name: /workspace menu$/ })).toBeNull();
  });
});
