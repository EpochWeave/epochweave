import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component } from '../src/shared/metadata/metadata';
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
let api: FakeApi;
const open = (): void => {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/workflows`] })} />
    </Providers>,
  );
};

beforeEach(() => {
  api = new FakeApi({
    version: 1,
    modules: [],
    components: [
      c('object:custom.price', 'object', { key: 'custom.price', labelSingular: 'Price', labelPlural: 'Prices', titleField: 'name' }),
      c('field:custom.price.name', 'field', { object: 'custom.price', key: 'name', type: 'text', label: 'Name' }),
      c('workflow:custom.prices', 'workflow', {
        name: 'Make the first prices',
        description: 'A price for each service.',
        trigger: { type: 'manual', whileNone: 'custom.price' },
        steps: [{ id: 'make', type: 'recordCreate', object: 'custom.price', values: { name: 'Wash' } }],
        enabled: true,
      }),
    ],
    tenantEntries: [],
  });
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('what gets a system ready', () => {
  it('is offered until it has run, and says why when it stops', async () => {
    api.runs = [{ id: 'run-1', workflow: 'workflow:custom.prices', status: 'failed', error: { message: 'No currency' }, steps: [] }];
    open();
    const offer = await screen.findByRole('note', { name: 'Make the first prices' });
    expect(offer.textContent).toContain('A price for each service.');
    fireEvent.click(screen.getByRole('button', { name: 'Do it now' }));
    await waitFor(() => {
      expect(offer.textContent).toContain('It stopped: No currency');
    });
    api.runs = [{ id: 'run-2', workflow: 'workflow:custom.prices', status: 'completed', steps: [] }];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(screen.queryByRole('note', { name: 'Make the first prices' })).toBeNull();
    });
    expect(api.calls.filter((x) => x.name === 'workflows.start').map((x) => x.input)).toEqual([
      { workflow: 'workflow:custom.prices' },
      { workflow: 'workflow:custom.prices' },
    ]);
  });

  it('stays away once closed', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Not now: Make the first prices' }));
    expect(screen.queryByRole('note', { name: 'Make the first prices' })).toBeNull();
    cleanup();
    open();
    await screen.findByRole('link', { name: 'Make the first prices' });
    expect(screen.queryByRole('note', { name: 'Make the first prices' })).toBeNull();
  });
});
