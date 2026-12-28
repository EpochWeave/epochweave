/** While data is on its way, screens show their own shape and never say that something is empty. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PageLoading } from '../src/app/page-loading';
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
  definedBy: 'module:crm',
  propSources: {},
});
const field = (object: string, key: string, type: string, label: string, more: Record<string, unknown> = {}): Component =>
  comp(`field:${object}.${key}`, 'field', { object, key, type, label, ...more });

let api: FakeApi;
/** Commands whose answers wait until `release`. */
let held: Map<string, () => void>;
const asked = new Set<string>();

function open(path: string, ...hold: string[]): void {
  const waiting = new Map(
    hold.map((name) => {
      let go = (): void => undefined;
      const answer = new Promise<void>((resolve) => {
        go = resolve;
      });
      return [name, { answer, go }] as const;
    }),
  );
  held = new Map([...waiting].map(([name, w]) => [name, w.go]));
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <Providers
      fetchImpl={async (url, init) => {
        const name = /\/commands\/(.+)$/.exec(url)?.[1] ?? '';
        asked.add(name);
        await waiting.get(name)?.answer;
        return api.fetch(url, init);
      }}
    >
      <RouterProvider router={router} />
    </Providers>,
  );
}
const release = (name: string): void => held.get(name)?.();
const waitsFor = (name: string): Promise<void> =>
  waitFor(() => {
    expect(asked.has(name)).toBe(true);
  });

beforeEach(() => {
  asked.clear();
  api = new FakeApi({
    version: 7,
    modules: [{ key: 'crm', version: '1.0.0' }],
    components: [
      comp('object:crm.deal', 'object', { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals', titleField: 'name' }),
      field('crm.deal', 'name', 'text', 'Name'),
      field('crm.deal', 'amount', 'money', 'Amount'),
      field('crm.deal', 'status', 'status', 'Stage'),
      comp('flow:crm.deal', 'flow', {
        object: 'crm.deal',
        field: 'status',
        name: 'Deal stages',
        initial: 'open',
        states: { open: { label: 'Open', on: { win: { target: 'won' } } }, won: { label: 'Won', type: 'final' } },
      }),
      comp('object:crm.call', 'object', { key: 'crm.call', labelSingular: 'Call', labelPlural: 'Calls', titleField: 'topic' }),
      field('crm.call', 'topic', 'text', 'Topic'),
      field('crm.call', 'deal', 'relation', 'Deal', { target: 'crm.deal' }),
      comp('report:crm.pnl', 'report', {
        name: 'Profit and loss',
        period: 'range',
        datasets: {},
        elements: [
          { id: 'net', kind: 'kpi', title: 'Net profit', dataset: 'a' },
          { id: 'trend', kind: 'bar', title: 'Sales by month', dataset: 'a' },
        ],
      }),
    ],
    tenantEntries: [],
  });
  api.records = [
    {
      id: DEAL,
      object: 'crm.deal',
      version: 1,
      createdAt: '',
      updatedAt: '',
      createdBy: { type: 'user', id: 'u1' },
      updatedBy: { type: 'user', id: 'u1' },
      values: { name: 'Acme mill', status: 'open' },
    },
  ];
  window.localStorage.setItem('ew.session', JSON.stringify({ expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('while data is on its way', () => {
  it('a list shows its own columns, and does not say that nothing matches', async () => {
    open(`/w/${WS}/o/crm.deal`, 'records.list');
    const grid = await screen.findByRole('grid', { name: 'Deals' });
    await waitsFor('records.list');
    expect(
      within(grid)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(expect.arrayContaining(['Name', 'Amount', 'Stage']));
    expect(within(grid).getAllByRole('row', { hidden: true }).length).toBeGreaterThan(5);
    expect(screen.queryByText('Nothing matches this view.')).toBeNull();
    release('records.list');
    expect(await within(grid).findByRole('button', { name: 'Acme mill' })).toBeTruthy();
    expect(within(grid).getAllByRole('row', { hidden: true })).toHaveLength(2);
  });

  it('a list never shows rows under the columns of a view that is about to change', async () => {
    open(`/w/${WS}/o/crm.deal`, 'views.list');
    const grid = await screen.findByRole('grid', { name: 'Deals' });
    await waitsFor('records.list');
    expect(within(grid).queryByRole('button', { name: 'Acme mill' })).toBeNull();
    release('views.list');
    expect(await within(grid).findByRole('button', { name: 'Acme mill' })).toBeTruthy();
  });

  it('a record shows its sections, field names and stages', async () => {
    open(`/w/${WS}/o/crm.deal/${DEAL}`, 'records.get');
    await screen.findByText('Opening the deal');
    for (const known of ['Amount', 'Open', 'Won']) expect(screen.getAllByText(known).length).toBeGreaterThan(0);
    release('records.get');
    expect(await screen.findByRole('heading', { name: /Acme mill/ })).toBeTruthy();
    expect(screen.queryByText('Opening the deal')).toBeNull();
  });

  it('the parts of a record do not call themselves empty', async () => {
    open(`/w/${WS}/o/crm.deal/${DEAL}`, 'records.list', 'records.history');
    await screen.findByRole('heading', { name: /Acme mill/ });
    await waitsFor('records.history');
    await waitsFor('records.list');
    expect(screen.queryByText('Nothing yet.')).toBeNull();
    expect(screen.queryByText('No calls yet.')).toBeNull();
    api.records = api.records.filter((r) => r.object === 'crm.deal' && r.values['deal'] !== undefined);
    release('records.list');
    expect(await screen.findByText('No calls yet.')).toBeTruthy();
  });

  it('a report shows its blocks by name', async () => {
    open(`/w/${WS}/r/crm.pnl`, 'reports.run');
    await screen.findByText('Working out the figures');
    expect(screen.getByText('Net profit')).toBeTruthy();
    expect(screen.getByText('Sales by month')).toBeTruthy();
    expect(screen.queryByText('No data.')).toBeNull();
  });

  it('opening the workspace shows the frame and the page that was asked for', async () => {
    open(`/w/${WS}/approvals`, 'metadata.resolved');
    expect(await screen.findByText('Opening the workspace')).toBeTruthy();
    expect(screen.getByText('Asked by me')).toBeTruthy();
    // It is a picture of the page, not the page: nothing in it can be found as a control or a landmark.
    expect(screen.queryByRole('main')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    release('metadata.resolved');
    expect(await screen.findByRole('tab', { name: 'Asked by me' })).toBeTruthy();
  });
});

describe('the shape of a page before its code is here', () => {
  const paths = [
    ...['/', '/o/crm.deal', `/o/crm.deal/${DEAL}`, '/r/pnl', '/d/team', '/s/till', '/setup', '/reports', '/approvals'],
    ...['/workflows', '/workflows/runs', '/workflows/workflow:x', '/settings/members', '/profile', '/publishing', '/builder', '/compose'],
  ];
  it.each(paths)('exists for %s', (path) => {
    render(
      <MemoryRouter>
        <PageLoading path={path} />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('the frame drawn before the app reads the keys that the app writes', () => {
    const ahead = readFileSync(join(import.meta.dirname, '../public/ahead.js'), 'utf8');
    const source = (path: string): string => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
    for (const [key, path] of [
      ['ew.theme', 'shared/workspace/theme.ts'],
      ['ew.session', 'shared/workspace/session.tsx'],
      ['ew.sidebar', 'features/sidebar/sidebar-state.ts'],
    ] as const) {
      expect(source(path)).toContain(`'${key}'`);
      expect(ahead).toContain(`'${key}'`);
    }
  });
});
