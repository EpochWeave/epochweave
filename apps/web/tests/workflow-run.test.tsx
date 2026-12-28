/** Running a workflow from a record: the page stays with it and shows what came of it. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const DEAL = '0190f5a2-0000-7000-8000-0000000000a1';
const comp = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'tenant',
  propSources: {},
});
const AT = '2026-12-27T08:00:00Z';
let api: FakeApi;

beforeEach(async () => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
  api = new FakeApi({
    version: 1,
    modules: [],
    components: [
      comp('object:crm.deal', 'object', { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals' }),
      comp('field:crm.deal.name', 'field', { object: 'crm.deal', key: 'name', type: 'text', label: 'Name' }),
      comp('workflow:crm.tidy', 'workflow', { name: 'Tidy up', trigger: { type: 'manual', object: 'crm.deal' }, steps: [] }),
    ],
    tenantEntries: [],
  });
  const by = { type: 'user', id: 'u1' };
  api.records = [
    { id: DEAL, object: 'crm.deal', version: 1, createdAt: AT, updatedAt: AT, createdBy: by, updatedBy: by, values: { name: 'Acme' } },
  ];
  api.runs = [{ id: 'run1', status: 'running' }];
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/o/crm.deal/${DEAL}`] })} />
    </Providers>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Tidy up' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});
const asked = (name: string): number => api.calls.filter((c) => c.name === name).length;

it('waits until it is done, then shows the record as it is now', async () => {
  await waitFor(() => {
    expect(asked('workflows.run')).toBe(1);
  });
  expect(screen.getByRole('button', { name: 'Tidy up' })).toHaveProperty('disabled', true);
  const reads = asked('records.get');
  api.runs = [{ id: 'run1', status: 'completed' }];
  expect(await screen.findByText('Tidy up: done', {}, { timeout: 3000 })).toBeTruthy();
  await waitFor(() => {
    expect(asked('records.get')).toBeGreaterThan(reads);
  });
});

it.each([
  [{ status: 'failed', error: { step: 'a', message: 'The deposit is missing' } }, 'Tidy up: The deposit is missing'],
  [{ status: 'waiting' }, 'Tidy up: waiting for someone'],
])('says how it ended: %j', async (run, message) => {
  api.runs = [{ id: 'run1', ...run }];
  expect(await screen.findByText(message, {}, { timeout: 3000 })).toBeTruthy();
});
