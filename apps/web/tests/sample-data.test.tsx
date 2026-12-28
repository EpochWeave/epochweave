/** Sample data (ADR 0045): load it, see the notice, and decide when people's records use it. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const DEFINED = [{ id: 'sample:crm.demo', name: 'A month of deals', description: 'Deals around today', records: 12 }];
const LOADED = [{ object: 'crm.deal', label: 'Deals', records: 12 }];
let api: FakeApi;

function open(path: string): void {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/${path}`] })} />
    </Providers>,
  );
}
const callsTo = (name: string) => api.calls.filter((c) => c.name === name);

beforeEach(() => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
  api = new FakeApi({ version: 1, modules: [], components: [], tenantEntries: [] });
  api.sampleData = { defined: DEFINED, loaded: [], running: null, error: null };
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('Settings > Sample data', () => {
  it('loads in one action, says it is running, and shows the notice when it is there', async () => {
    open('settings/sample-data');
    expect(await screen.findByText('12 records')).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Load sample data' }));
    expect(await screen.findByText(/Loading sample data/)).toBeTruthy();
    expect(callsTo('sampleData.load')).toHaveLength(1);
    api.sampleData = { defined: DEFINED, loaded: LOADED, running: null, error: null };
    expect(await screen.findByText(/This workspace holds sample data/, {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'In the workspace now: 12 sample records' })).toBeTruthy();
  });

  it('says how many records of each kind it makes', async () => {
    const component = (id: string, type: 'object' | 'sample', props: object): Component => ({
      id,
      type,
      props: { ...props },
      ownership: {},
      definedBy: 'tenant',
      propSources: {},
    });
    const deal = (id: string) => ({ id, object: 'crm.deal', values: {} });
    const elements = [deal('a'), deal('b'), { id: 'c', change: 'a', events: ['win'] }];
    api = new FakeApi({
      version: 1,
      modules: [],
      components: [
        component('object:crm.deal', 'object', { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals' }),
        component('sample:crm.demo', 'sample', { name: 'A month of deals', elements }),
      ],
      tenantEntries: [],
    });
    api.sampleData = { defined: DEFINED, loaded: [], running: null, error: null };
    open('settings/sample-data');
    const set = await screen.findByRole('region', { name: 'A month of deals' });
    expect(
      within(set)
        .getAllByRole('listitem')
        .map((x) => x.textContent),
    ).toEqual(['2Deals']);
  });

  it('explains why a request failed', async () => {
    api.sampleData = { defined: DEFINED, loaded: [], running: null, error: 'A month of deals, "d4": The price must be more than 0' };
    open('settings/sample-data');
    expect((await screen.findByRole('alert')).textContent).toContain('changed nothing. A month of deals, "d4"');
  });

  it('removes after asking, and says how many changed in a demo', async () => {
    api.sampleData = { defined: DEFINED, loaded: LOADED, running: null, error: null };
    api.samplePreview = { records: 12, changed: 2, used: [], usedTotal: 0, kept: 0 };
    open('settings/sample-data');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove sample data?' });
    expect(await within(dialog).findByText(/2 sample records were changed/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(callsTo('sampleData.remove')[0]?.input).toEqual({});
    });
  });

  it('names people’s records that use sample records, and keeps those only when asked', async () => {
    api.sampleData = { defined: DEFINED, loaded: LOADED, running: null, error: null };
    api.samplePreview = {
      records: 12,
      changed: 0,
      used: [{ sample: { object: 'crm.deal', id: 's1', title: 'Sample deal' }, by: { object: 'crm.note', id: 'n1', title: 'My note' } }],
      usedTotal: 3,
      kept: 5,
    };
    open('settings/sample-data');
    fireEvent.click(await screen.findByRole('button', { name: 'Reset' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset sample data?' });
    expect((await within(dialog).findByRole('link', { name: 'My note' })).getAttribute('href')).toBe(`/w/${WS}/o/crm.note/n1`);
    expect(within(dialog).getByText('And 2 more links.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep 5 records and reset the rest' }));
    await waitFor(() => {
      expect(callsTo('sampleData.reset')[0]?.input).toEqual({ keepUsed: true });
    });
  });
});

describe('the notice', () => {
  it('is on every page for everyone, with the link only for people who change the setup', async () => {
    api.sampleData = { defined: DEFINED, loaded: LOADED, running: null, error: null };
    api.capabilities = [];
    open('approvals');
    const notice = await screen.findByText(/This workspace holds sample data/);
    expect(notice).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Sample data' })).toBeNull();
  });
});
