import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Client, ConnectorVersion, Me, Version } from '../src/api';
import { Providers } from '../src/providers';
import { routes } from '../src/router';

const WS = '0190f5a2-0000-7000-8000-000000000001';

/** Types a code into the six boxes, one digit each. */
function typeCode(scope: HTMLElement, code: string): void {
  code.split('').forEach((d, i) => {
    fireEvent.change(within(scope).getByLabelText(`Digit ${String(i + 1)}`), { target: { value: d } });
  });
}

/** The console's API in memory: answers by method and path; every call is kept with its headers. */
class FakeConsole {
  calls: { method: string; path: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  signedIn = true;
  me: Me = {
    staff: {
      id: 's1',
      email: 'amina@epochweave.test',
      name: 'Amina',
      roles: ['owner'],
      status: 'active',
      twoFactor: true,
      createdAt: '2026-12-01T00:00:00Z',
    },
    capabilities: [
      'staff.manage',
      'log.readAll',
      'modules.review',
      'publishers.manage',
      'clients.read',
      'clients.suspend',
      'clients.notes',
      'support.access',
      'clients.ownership',
      'accounts.read',
      'accounts.manage',
      'accounts.lock',
      'platform.switches',
      'announcements.manage',
      'health.read',
      'connectors.manage',
    ],
    roles: ['owner', 'reviewer', 'support', 'operations'],
    grantHours: [1, 24, 72],
  };
  client: Client = {
    id: WS,
    name: 'Corner Shop',
    createdAt: '2026-12-10T08:00:00Z',
    ownerEmail: 'boss@shop.test',
    ownerName: 'Joyce Mwangi',
    members: 3,
    currency: 'KES',
    timeZone: 'Africa/Nairobi',
    sandboxes: 1,
    customizations: 4,
    modules: [{ key: 'accounting', version: '0.7.0' }],
    metadataVersion: 12,
    failedRuns7d: 2,
    openAccess: 0,
    sandboxOf: null,
    suspended: null,
    closing: null,
  };
  version: Version = {
    key: 'acme-notes',
    version: '1.1.0',
    name: 'Acme Notes',
    publisher: 'Acme Tools',
    status: 'waiting',
    digest: `sha256:${'a'.repeat(64)}`,
    uploadedAt: '2026-12-24T10:00:00Z',
    reviewedAt: null,
    reason: null,
    report: { ok: true, issues: [] },
    permissions: { objects: ['acmenotes.note'], changes: [], extensions: [], requires: [], listens: [], publishes: [] },
    featured: false,
    summary: 'Notes for the team',
    description: 'Notes with a word count',
    categories: ['tools'],
  };

  account = {
    id: 'u1',
    email: 'joyce@shop.test',
    name: 'Joyce Mwangi',
    createdAt: '2026-11-01T08:00:00Z',
    locked: false,
    mfa: true,
    hasPassword: true,
    workspaces: 1,
    lastSeenAt: '2026-12-25T07:00:00Z',
    pausedUntil: null,
  };
  accountDetail() {
    return {
      account: this.account,
      memberships: [{ tenantId: WS, name: 'Corner Shop', role: 'owner' }],
      activeSessions: 2,
      providers: [],
      activity: [],
    };
  }
  switches = [
    {
      key: 'signups',
      label: 'Sign-up',
      description: 'New people can create an account and a workspace.',
      perWorkspace: false,
      optIn: false,
      enabled: true,
      updatedAt: null,
      updatedBy: null,
      offIn: [],
      onIn: [],
    },
    {
      key: 'ai',
      label: 'AI composer',
      description: 'Workspaces can design with the AI composer.',
      perWorkspace: true,
      optIn: false,
      enabled: true,
      updatedAt: null,
      updatedBy: null,
      offIn: [],
      onIn: [],
    },
    {
      key: 'workspaceConnectors',
      label: 'Workspace connectors',
      description: 'Workspaces can write and import their own connectors.',
      perWorkspace: true,
      optIn: true,
      enabled: true,
      updatedAt: null,
      updatedBy: null,
      offIn: [] as { tenantId: string; name: string }[],
      onIn: [] as { tenantId: string; name: string }[],
    },
  ];

  sms: ConnectorVersion | undefined;
  private smsListing() {
    const v = this.sms;
    if (v === undefined) return undefined;
    return {
      key: v.key,
      name: v.definition.name,
      summary: v.definition.summary,
      category: 'messaging',
      publisher: 'EpochWeave',
      official: true,
      featured: false,
      published: v.status === 'approved' ? v.version : null,
      newest: { version: v.version, status: v.status },
      signIn: v.definition.auth.type,
      oauthApp: null,
    };
  }

  private routes(method: string, path: string, body: Record<string, unknown>): [number, unknown] {
    const p = path.split('?')[0] ?? '';
    if (!this.signedIn && !p.startsWith('/v1/auth') && !p.startsWith('/v1/invites'))
      return [401, { code: 'UNAUTHENTICATED', message: 'Sign in to the console' }];
    const key = `${method} ${p}`;
    switch (key) {
      case 'GET /v1/me':
        return [200, this.me];
      case 'POST /v1/auth/sign-in':
        return body['password'] === 'right passphrase!'
          ? [200, { challenge: 'ch1' }]
          : [401, { code: 'UNAUTHENTICATED', message: 'The email, password or code is not right' }];
      case 'POST /v1/auth/verify':
        this.signedIn = true;
        return [200, { staff: this.me.staff }];
      case 'GET /v1/clients':
        return [200, { clients: [this.client] }];
      case `GET /v1/clients/${WS}`:
        return [200, { client: this.client, notes: [], access: [], activity: [] }];
      case `POST /v1/clients/${WS}/suspend`:
        this.client = { ...this.client, suspended: { at: '2026-12-25T09:00:00Z', reason: String(body['reason']) } };
        return [200, { client: this.client }];
      case 'GET /v1/modules/review':
        return [
          200,
          {
            versions: [
              {
                ...this.version,
                verified: true,
                change: {
                  against: '1.0.0',
                  added: 1,
                  changed: 0,
                  removed: 0,
                  newPermissions: ['Runs code at record.save on acmenotes.note, reading tenants'],
                },
              },
            ],
          },
        ];
      case 'GET /v1/modules/acme-notes/1.1.0':
        return [
          200,
          {
            version: this.version,
            diff: {
              against: '1.0.0',
              added: [{ id: 'field:acmenotes.note.tags', type: 'field', label: 'Tags' }],
              removed: [],
              changed: [],
              unchanged: 5,
              examples: 1,
              newPermissions: ['Runs code at record.save on acmenotes.note, reading tenants'],
            },
            history: [],
            installs: 37,
            publisher: { id: 'p1', name: 'Acme Tools', verified: true, endorsements: 2, suspended: null, keys: [], members: [] },
          },
        ];
      case 'POST /v1/modules/acme-notes/1.1.0/approve':
        this.version = { ...this.version, status: 'approved' };
        return [204, undefined];
      case 'GET /v1/staff':
        return [200, { staff: [this.me.staff] }];
      case 'POST /v1/staff':
        return [
          201,
          {
            staff: {
              id: 's2',
              email: body['email'],
              name: body['name'],
              roles: body['roles'],
              status: 'invited',
              twoFactor: false,
              createdAt: '2026-12-25T00:00:00Z',
            },
            inviteLink: 'http://console.test/invite#one-time-token',
          },
        ];
      case 'GET /v1/accounts':
        return [200, { accounts: [this.account] }];
      case 'GET /v1/accounts/u1':
        return [200, this.accountDetail()];
      case 'POST /v1/accounts/u1/reset-two-factor':
        this.account = { ...this.account, mfa: false };
        return [200, this.accountDetail()];
      case 'GET /v1/platform/switches':
        return [200, { switches: this.switches }];
      case `POST /v1/platform/switches/workspaceConnectors/workspaces/${WS}`:
        this.switches = this.switches.map((x) =>
          x.key === 'workspaceConnectors'
            ? {
                ...x,
                offIn: body['enabled'] === false ? [{ tenantId: WS, name: 'Corner Shop' }] : [],
                onIn: body['enabled'] === true ? [{ tenantId: WS, name: 'Corner Shop' }] : [],
              }
            : x,
        );
        return [200, { switches: this.switches }];
      case 'POST /v1/platform/switches/signups':
        this.switches = this.switches.map((x) => (x.key === 'signups' ? { ...x, enabled: body['enabled'] === true } : x));
        return [200, { switches: this.switches }];
      case 'GET /v1/platform/health':
        return [
          200,
          {
            checkedAt: '2026-12-25T10:00:00Z',
            database: { ok: true, migrations: 42, latestMigration: '0008_workspace_deletion', sizeBytes: 52_428_800, latencyMs: 3 },
            events: { waiting: 4, oldestSeconds: 180, retrying: 1, dead: 0 },
            workflows: { failed24h: 2, running: 1, waiting: 3 },
            permissions: { queued: 0 },
            workspaces: { total: 12, suspended: 1, closing: 1, deleted: 2 },
            rates: { newestDay: '2026-12-24' },
          },
        ];
      case 'GET /v1/log':
        return [200, { entries: [] }];
      case 'GET /v1/connectors':
        return [200, { connectors: this.sms ? [this.smsListing()] : [] }];
      case 'GET /v1/connectors/review':
        return [200, { versions: this.sms && path.includes(this.sms.status) ? [this.sms] : [] }];
      case 'POST /v1/connectors/check': {
        const d = body['definition'] as { key?: string };
        return [200, { issues: /^[a-z][a-z0-9-]+$/.test(d.key ?? '') ? [] : [{ path: 'key', message: 'Use lowercase letters' }] }];
      }
      case 'POST /v1/connectors/drafts': {
        const definition = body['definition'] as ConnectorVersion['definition'];
        this.sms = {
          key: definition.key,
          version: definition.version,
          status: 'draft',
          digest: `sha256:${'b'.repeat(64)}`,
          publisher: 'EpochWeave',
          uploadedAt: '2026-12-26T08:00:00Z',
          updatedAt: '2026-12-26T08:00:00Z',
          reviewedAt: null,
          reason: null,
          test: null,
          definition,
        };
        return [200, this.sms];
      }
      case 'GET /v1/connectors/local-sms':
        return this.sms
          ? [200, { listing: this.smsListing(), versions: [this.sms] }]
          : [404, { code: 'NOT_FOUND', message: 'No such connector' }];
      case 'POST /v1/connectors/local-sms/1.0.0/test': {
        const ok = (body['settings'] as { secrets?: Record<string, string> }).secrets?.['apiKey'] === 'live-key';
        const detail = ok ? 'Local SMS answered 200' : 'Local SMS answered 401: Bad key';
        if (this.sms) this.sms = { ...this.sms, test: { ok, detail, at: '2026-12-26T08:01:00Z', by: 'Amina', current: true } };
        return [200, { ok, detail, status: ok ? 200 : 401, data: ok ? { balance: 120 } : { message: 'Bad key' } }];
      }
      case 'POST /v1/connectors/local-sms/1.0.0/publish':
        if (this.sms) this.sms = { ...this.sms, status: 'approved', reviewedAt: '2026-12-26T08:02:00Z' };
        return [204, undefined];
      default:
        return [404, { code: 'NOT_FOUND', message: `No route ${key}` }];
    }
  }

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const method = init.method ?? 'GET';
    const body = (typeof init.body === 'string' ? JSON.parse(init.body) : {}) as Record<string, unknown>;
    this.calls.push({ method, path: url, body, headers: (init.headers ?? {}) as Record<string, string> });
    await Promise.resolve();
    const [status, out] = this.routes(method, url, body);
    return status === 204
      ? new Response(null, { status })
      : new Response(JSON.stringify(out), { status, headers: { 'content-type': 'application/json' } });
  };
}

let api: FakeConsole;
function open(path: string): void {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </Providers>,
  );
}
beforeEach(() => {
  api = new FakeConsole();
});
afterEach(() => {
  cleanup();
});

describe('the operator console', () => {
  it('without a session, sends you to sign in; signs in with a password and then a code', async () => {
    api.signedIn = false;
    open('/clients');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'amina@epochweave.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'right passphrase!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeTruthy();
    typeCode(document.body, '123456');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeTruthy();
    // Every change carries the console header.
    expect(api.calls.filter((c) => c.method === 'POST').every((c) => c.headers['x-ew-staff'] === '1')).toBe(true);
  });

  it('shows only what the staff member’s roles allow', async () => {
    api.me = { ...api.me, staff: { ...api.me.staff, roles: ['reviewer'] }, capabilities: ['modules.review', 'publishers.manage'] };
    open('/');
    expect(await screen.findByRole('heading', { name: 'Module review' })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Console' });
    expect(within(nav).queryByRole('link', { name: 'Clients' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Staff' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Publishers' })).toBeTruthy();
  });

  it('suspends a workspace only with a reason and a fresh code', async () => {
    open('/clients');
    fireEvent.click(await screen.findByRole('link', { name: 'Corner Shop' }));
    expect(await screen.findByText('Africa/Nairobi')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Suspend workspace' });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Sending spam through workflows' } });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    typeCode(dialog, '654321');
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(api.calls.find((c) => c.path.endsWith('/suspend'))?.body).toEqual({
        reason: 'Sending spam through workflows',
        code: '654321',
      });
    });
    expect(await screen.findByText('Sending spam through workflows')).toBeTruthy();
  });

  it('a reviewer sees what changed and what new permissions a version asks for, and approves it', async () => {
    open('/modules');
    fireEvent.click(await screen.findByRole('link', { name: /Acme Notes/ }));
    expect(await screen.findByRole('heading', { name: 'Since 1.0.0' })).toBeTruthy();
    expect(screen.getByText('Asks for more than 1.0.0 did')).toBeTruthy();
    expect(screen.getByText('Tags')).toBeTruthy();
    expect(screen.getByText('37 workspaces')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'One more text field' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.path.endsWith('/approve'))?.body).toEqual({ reason: 'One more text field' });
    });
  });

  it('an owner invites staff and sees the one-time link once', async () => {
    open('/staff');
    fireEvent.click(await screen.findByRole('button', { name: 'Invite staff' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Wanjiru' } });
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'wanjiru@epochweave.test' } });
    fireEvent.click(within(dialog).getByLabelText(/Support/));
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Joins the support team' } });
    typeCode(dialog, '111222');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Invite' }));
    expect(await screen.findByText('http://console.test/invite#one-time-token')).toBeTruthy();
    expect(api.calls.find((c) => c.method === 'POST' && c.path === '/v1/staff')?.body).toMatchObject({
      email: 'wanjiru@epochweave.test',
      roles: ['support'],
      code: '111222',
    });
  });

  it('finds a customer account and resets two-factor only with a reason and a fresh code', async () => {
    open('/accounts');
    fireEvent.click(await screen.findByText('Joyce Mwangi'));
    expect(await screen.findByRole('heading', { name: 'Joyce Mwangi' })).toBeTruthy();
    expect(screen.getByText('2 open')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Reset two-factor' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Reset two-factor' });
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Lost phone; ID checked on a call' } });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    typeCode(dialog, '123456');
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(api.calls.find((c) => c.path === '/v1/accounts/u1/reset-two-factor')?.body).toEqual({
        reason: 'Lost phone; ID checked on a call',
        code: '123456',
      });
    });
  });

  it('shows platform health and turns a feature off for everyone with a fresh code', async () => {
    open('/platform');
    expect(await screen.findByText('Events are waiting longer than a minute. Check that the worker is running and ready.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Switches' }));
    const row = (await screen.findByText('Sign-up')).closest('div.flex.flex-col') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Turn off' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Bot sign-ups this morning' } });
    typeCode(dialog, '654321');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByText('Off for everyone')).toBeTruthy();
    expect(api.calls.find((c) => c.path === '/v1/platform/switches/signups')?.body).toEqual({
      enabled: false,
      reason: 'Bot sign-ups this morning',
      code: '654321',
    });
  });

  it('turns workspace connectors off for one client while everyone else keeps them, and back', async () => {
    open('/clients');
    fireEvent.click(await screen.findByRole('link', { name: 'Corner Shop' }));
    await screen.findByText('Africa/Nairobi');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Stop their own connectors' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/although other workspaces keep it/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Paused while we review their connectors' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off here' }));
    await waitFor(() => {
      expect(api.calls.filter((c) => c.path.endsWith(`/workspaceConnectors/workspaces/${WS}`)).map((c) => c.body['enabled'])).toEqual([
        false,
      ]);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Let them write their own connectors' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Review finished, all good' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn on here' }));
    await waitFor(() => {
      expect(api.calls.filter((c) => c.path.endsWith(`/workspaceConnectors/workspaces/${WS}`)).map((c) => c.body['enabled'])).toEqual([
        false,
        null,
      ]);
    });
  });

  it('staff write a connector, test it against the service and publish it only after a passing test', async () => {
    open('/connectors/new');
    const editor = await screen.findByLabelText('Connector definition');
    await screen.findByText(/^Checks:/);
    const def = {
      schema: 1,
      key: 'local-sms',
      version: '1.0.0',
      name: 'Local SMS',
      summary: 'Texts to phones',
      baseUrl: 'https://sms.example.com',
      fields: [{ key: 'apiKey', label: 'API key', type: 'secret', required: true }],
      auth: { type: 'apiKey', in: 'header', name: 'X-Api-Key', value: '{{fields.apiKey}}' },
      actions: [{ key: 'balance', name: 'Balance', kind: 'read', request: { method: 'GET', path: '/balance' } }],
      test: { request: { method: 'GET', path: '/balance' } },
    };
    fireEvent.change(editor, { target: { value: JSON.stringify({ ...def, key: 'Bad Key' }) } });
    expect(await screen.findByText('Use lowercase letters')).toBeTruthy();
    fireEvent.change(editor, { target: { value: JSON.stringify(def) } });
    await screen.findByText(/^Checks:/);
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    let dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'SMS for Kenyan shops' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(true);

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Test' }));
    fireEvent.change(await screen.findByLabelText(/API key/), { target: { value: 'live-key' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(await screen.findByText('Local SMS answered 200')).toBeTruthy();
    expect(api.calls.find((c) => c.path.endsWith('/test'))?.body).toEqual({
      settings: { fields: {}, secrets: { apiKey: 'live-key' } },
      run: { kind: 'test' },
    });
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Tested against the sandbox' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.path.endsWith('/publish'))?.body).toEqual({ reason: 'Tested against the sandbox' });
    });
    expect(await screen.findByText('Published and signed')).toBeTruthy();
  });
});
