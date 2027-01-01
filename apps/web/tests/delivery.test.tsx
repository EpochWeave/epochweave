/**
 * Delivering a system to a client (ADR 0043): an invited client joins without sign-up and without a
 * workspace of their own, sees the system but none of its setup, and the owner moves between
 * client workspaces and makes new ones.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component, ResolvedMetadata } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const OTHER = '0190f5a2-0000-7000-8000-000000000002';
const TOKEN = 'invitation-token-of-forty-three-characters-x';
const comp = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'module:crm',
  propSources: {},
});
const metadata = (): ResolvedMetadata => ({
  version: 1,
  modules: [{ key: 'crm', version: '1.0.0' }],
  components: [
    comp('object:crm.deal', 'object', { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals', titleField: 'name' }),
    comp('field:crm.deal.name', 'field', { object: 'crm.deal', key: 'name', type: 'text', label: 'Name', required: true }),
  ],
  tenantEntries: [],
});

let api: FakeApi;
let router: ReturnType<typeof createMemoryRouter>;
function open(path: string): void {
  router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={router} />
    </Providers>,
  );
}
const signedIn = (): void => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
};

beforeEach(() => {
  api = new FakeApi(metadata());
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('joining from an invitation', () => {
  it('shows who invited which address and joins with a new name and password, no workspace of their own', async () => {
    api.auth[`invitations/${TOKEN}`] = () => ({ workspaceName: 'Fictional Hire Co', email: 'client@fictional.test' });
    api.auth['invitations/join'] = () => ({
      token: 'new',
      expiresAt: '2999-01-01T00:00:00Z',
      user: { id: 'u2', email: 'client@fictional.test', displayName: 'Amina Client' },
      workspaceId: WS,
    });
    open(`/invite/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Join Fictional Hire Co' })).toBeTruthy();
    expect(screen.getByText('client@fictional.test')).toBeTruthy();
    expect(screen.queryByLabelText('Workspace name')).toBeNull();
    expect(screen.getByRole('link', { name: 'Sign in to join' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Amina Client' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a long and memorable passphrase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join Fictional Hire Co' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/w/${WS}`);
    });
    expect(api.calls.find((c) => c.name === 'auth:invitations/join')?.input).toEqual({
      token: TOKEN,
      displayName: 'Amina Client',
      password: 'a long and memorable passphrase',
    });
  });

  it('says plainly when a link has been used or has expired', async () => {
    api.auth[`invitations/${TOKEN}`] = () =>
      new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'This invitation is not valid any more' }), { status: 404 });
    open(`/invite/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'This invitation cannot be used' })).toBeTruthy();
  });

  it('tells newcomers to use their invitation when sign-up is closed', async () => {
    api.auth['sign-up'] = () => ({ open: false });
    open('/sign-in');
    expect(await screen.findByText('New here? Open the invitation link you were sent.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Create a workspace' })).toBeNull();
    cleanup();
    open('/sign-up');
    expect(await screen.findByRole('heading', { name: 'Sign-up is by invitation' })).toBeTruthy();
  });
});

describe('a client uses the system without its setup', () => {
  beforeEach(() => {
    signedIn();
    api.capabilities = [];
    api.auth['me'] = () => ({
      user: { id: 'u2', email: 'client@fictional.test', displayName: 'Amina Client' },
      workspaces: [{ tenantId: WS, workspaceName: 'Fictional Hire Co', role: 'client' }],
    });
  });

  it('has no Builder, Build with AI, Settings, assistant or new workspace', async () => {
    open(`/w/${WS}/o/crm.deal`);
    await screen.findByRole('heading', { name: 'Deals' });
    expect(screen.queryByRole('button', { name: 'Assistant' })).toBeNull();
    expect(screen.queryByRole('button', { name: /workspace menu/ })).toBeNull();
    for (const page of ['Builder', 'Settings']) expect(screen.queryByRole('link', { name: page })).toBeNull();
    fireEvent.pointerDown(screen.getByRole('button', { name: /your account/ }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole('menu');
    const items = within(menu)
      .getAllByRole('menuitem')
      .map((i) => i.textContent);
    expect(items).toEqual(expect.arrayContaining(['Your profile', 'Sign out']));
    for (const hidden of ['Builder', 'Build with AI', 'Settings', 'New workspace']) expect(items).not.toContain(hidden);
  });

  it('explains instead of opening the Builder from its address', async () => {
    open(`/w/${WS}/builder/crm.deal`);
    expect(await screen.findByRole('heading', { name: 'This page is for setting the system up' })).toBeTruthy();
  });

  it('opens Settings with nothing to change', async () => {
    open(`/w/${WS}/settings`);
    expect(await screen.findByText(/Your role has no workspace settings to change/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Modules' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Members' })).toBeNull();
  });
});

describe('the owner moves between client workspaces', () => {
  it('opens another workspace and makes a new one from the workspace menu', async () => {
    signedIn();
    api.auth['me'] = () => ({
      user: { id: 'u1', email: 'vincent@studio.test', displayName: 'Vincent Builder' },
      workspaces: [
        { tenantId: WS, workspaceName: 'Studio', role: 'owner' },
        { tenantId: OTHER, workspaceName: 'Fictional Hire Co', role: 'owner' },
      ],
    });
    api.auth['workspaces'] = () => ({ tenantId: OTHER, workspaceName: 'Fictional Bakery', role: 'owner' });
    open(`/w/${WS}/o/crm.deal`);
    await screen.findByRole('heading', { name: 'Deals' });
    fireEvent.pointerDown(screen.getAllByRole('button', { name: /workspace menu/ })[0] as HTMLElement, { button: 0, ctrlKey: false });
    expect(await screen.findByRole('menuitem', { name: 'Open Fictional Hire Co' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'New workspace' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Workspace name/), { target: { value: 'Fictional Bakery' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create workspace' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/w/${OTHER}`);
    });
    expect(api.calls.find((c) => c.name === 'auth:workspaces')?.input).toEqual({ name: 'Fictional Bakery' });
  });
});
