import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { ResolvedMetadata } from '../src/domain/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const metadata = (): ResolvedMetadata => ({
  version: 3,
  modules: [],
  components: [
    {
      id: 'object:crm.deal',
      type: 'object',
      props: { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals', titleField: 'name' },
      ownership: {},
      definedBy: 'module:crm',
      propSources: {},
    },
  ],
  tenantEntries: [],
});

const PAYMENTS = {
  schema: 1,
  key: 'mobile-money',
  version: '1.0.0',
  name: 'Mobile money',
  summary: 'Ask customers to pay from their phones',
  category: 'payments',
  environments: [
    { key: 'sandbox', name: 'Sandbox', baseUrl: 'https://sandbox.pay.test' },
    { key: 'production', name: 'Production', baseUrl: 'https://api.pay.test' },
  ],
  fields: [
    { key: 'consumerKey', label: 'Consumer key', type: 'text', required: true },
    { key: 'consumerSecret', label: 'Consumer secret', type: 'secret', required: true },
  ],
  auth: {
    type: 'tokenExchange',
    request: { method: 'GET', path: '/token' },
    tokenPath: 'access_token',
    apply: { in: 'header', name: 'Authorization', value: 'Bearer {{auth.token}}' },
  },
  permissions: [
    { key: 'collect', label: 'Ask customers to pay', required: true },
    { key: 'refund', label: 'Send refunds', description: 'Moves money back to customers', default: false },
  ],
  actions: [],
  triggers: [],
};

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
  api.capabilities = [...api.capabilities, 'useConnections'];
  api.connectorCatalog = [{ source: 'workspace', definition: PAYMENTS, version: 1, platformApp: false }];
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('connections', () => {
  it('connects a service from the catalog with its environment, fields and permissions', async () => {
    open(`/w/${WS}/settings/connections`);
    fireEvent.click(await screen.findByRole('button', { name: 'Add connection' }));
    const catalog = await screen.findByRole('dialog', { name: 'Add a connection' });
    fireEvent.change(within(catalog).getByRole('textbox', { name: 'Search services' }), { target: { value: 'pay' } });
    expect(within(catalog).queryByText('Mail server')).toBeNull();
    fireEvent.click(within(catalog).getByRole('button', { name: /Mobile money/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Connect Mobile money' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Main till' } });
    fireEvent.change(within(dialog).getByLabelText(/Consumer key/), { target: { value: 'ck-1' } });
    fireEvent.change(within(dialog).getByLabelText(/Consumer secret/), { target: { value: 's3cret' } });
    const refund = within(dialog).getByRole('checkbox', { name: /Send refunds/ });
    expect(refund.getAttribute('data-state')).toBe('unchecked');
    expect(
      within(dialog)
        .getByRole('checkbox', { name: /Ask customers to pay/ })
        .hasAttribute('disabled'),
    ).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save connection' }));
    await waitFor(() => {
      expect(last('connections.define')).toEqual({
        connection: {
          key: 'mainTill',
          kind: 'connector',
          name: 'Main till',
          config: {
            connector: 'mobile-money',
            source: 'workspace',
            environment: 'sandbox',
            fields: { consumerKey: 'ck-1' },
            permissions: ['collect'],
            ownApp: false,
          },
          secrets: { consumerSecret: 's3cret' },
        },
      });
    });
  });

  it('shows which connections still need someone to sign in', async () => {
    api.connectorCatalog = [
      {
        source: 'workspace',
        platformApp: false,
        definition: {
          ...PAYMENTS,
          key: 'tasks',
          name: 'Tasks',
          category: 'projects',
          environments: undefined,
          baseUrl: 'https://tasks.test',
          auth: { type: 'oauth2', grant: 'authorizationCode', authorizeUrl: 'https://tasks.test/a', tokenUrl: 'https://tasks.test/t' },
        },
      },
    ];
    api.connections = [
      {
        key: 'team',
        kind: 'connector',
        name: 'Team tasks',
        config: { connector: 'tasks', source: 'workspace', fields: {}, permissions: [] },
        secretsSet: ['clientSecret'],
        version: 1,
      },
    ];
    open(`/w/${WS}/settings/connections`);
    expect(await screen.findByText('Needs sign-in')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('shows who published a connector in the catalog', async () => {
    api.connectorCatalog = [
      { source: 'platform', definition: { ...PAYMENTS, version: '1.2.0' }, platformApp: false, label: 'official', publisher: 'EpochWeave' },
    ];
    open(`/w/${WS}/settings/connections`);
    fireEvent.click(await screen.findByRole('button', { name: 'Add connection' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('By EpochWeave')).toBeTruthy();
  });

  it('keeps Settings > Connectors away unless EpochWeave lets the workspace write its own', async () => {
    api.customConnectors = false;
    open(`/w/${WS}/settings/connections`);
    await waitFor(() => {
      expect(api.calls.some((c) => c.name === 'connectors.custom')).toBe(true);
    });
    expect(await screen.findByText(/No connections yet/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Connectors' })).toBeNull();
    cleanup();
    api.customConnectors = true;
    open(`/w/${WS}/settings/connections`);
    expect(await screen.findByRole('link', { name: 'Connectors' })).toBeTruthy();
  });
});

describe('connectors', () => {
  it('imports an API description, keeps the chosen operations and saves the connector', async () => {
    api.connectorCatalog = [];
    api.imported = {
      definition: {
        ...PAYMENTS,
        key: 'pet-shop',
        name: 'Pet shop',
        actions: [
          { key: 'listPets', name: 'List pets', kind: 'read', input: [], request: { method: 'GET', path: '/pets' } },
          {
            key: 'deletePet',
            name: 'Delete a pet',
            kind: 'write',
            destructive: true,
            input: [],
            request: { method: 'DELETE', path: '/pets/{{input.id}}' },
          },
        ],
      },
      operations: [
        { key: 'listPets', name: 'List pets', method: 'GET', path: '/pets', kind: 'read', tag: 'pets' },
        { key: 'deletePet', name: 'Delete a pet', method: 'DELETE', path: '/pets/{id}', kind: 'write', tag: 'pets' },
      ],
      warnings: ['No server address is a full https address; set the base URL by hand'],
    };
    open(`/w/${WS}/settings/connectors`);
    expect(await screen.findByText('No connectors of your own yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import an API' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import an API description' });
    fireEvent.mouseDown(within(dialog).getByRole('tab', { name: 'Paste it' }));
    fireEvent.change(within(dialog).getByLabelText('The description'), { target: { value: '{"openapi":"3.0.0"}' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Read it' }));
    const pick = await screen.findByRole('dialog', { name: 'Pick what Pet shop should do' });
    expect(within(pick).getByText('No server address is a full https address; set the base URL by hand')).toBeTruthy();
    fireEvent.click(within(pick).getByRole('checkbox', { name: /Delete a pet/ }));
    fireEvent.click(within(pick).getByRole('button', { name: 'Start the connector with 1 action' }));
    expect(await screen.findByRole('heading', { name: 'Pet shop' })).toBeTruthy();
    expect(last('connectors.import')).toEqual({ text: '{"openapi":"3.0.0"}', select: ['listPets'] });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Actions (1)' }));
    expect(await screen.findByText('List pets')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save connector' }).hasAttribute('disabled')).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save connector' }));
    await waitFor(() => {
      expect((last('connectors.save') as { definition: { key: string } } | undefined)?.definition.key).toBe('pet-shop');
    });
  });
});

const CALL_V1 = {
  schema: 1,
  key: 'team-call',
  version: '1.0.0',
  name: 'Team Call',
  summary: 'Calls and messages for teams',
  category: 'messaging',
  baseUrl: 'https://api.call.test',
  fields: [],
  auth: { type: 'bearer', token: '{{fields.token}}' },
  permissions: [],
  groups: [
    { key: 'message', name: 'Message' },
    { key: 'call', name: 'Call' },
  ],
  actions: [
    {
      key: 'sendMessage',
      name: 'Send',
      kind: 'write',
      group: 'message',
      input: [
        { key: 'to', label: 'To', type: 'text', required: true },
        { key: 'text', label: 'Text', type: 'text', required: true },
        { key: 'channel', label: 'Channel', type: 'text' },
      ],
      request: { method: 'POST', path: '/messages' },
    },
    { key: 'readMessages', name: 'Read', kind: 'read', group: 'message', input: [], request: { method: 'GET', path: '/messages' } },
    {
      key: 'deleteMessage',
      name: 'Delete',
      kind: 'write',
      destructive: true,
      group: 'message',
      input: [],
      request: { method: 'DELETE', path: '/messages/1' },
    },
    { key: 'startCall', name: 'Start', kind: 'write', group: 'call', input: [], request: { method: 'POST', path: '/calls' } },
    { key: 'endCall', name: 'End', kind: 'write', group: 'call', input: [], request: { method: 'DELETE', path: '/calls/1' } },
  ],
  triggers: [
    {
      key: 'newMessage',
      name: 'New message',
      kind: 'poll',
      group: 'message',
      input: [],
      output: [{ key: 'text', label: 'Text', type: 'text' }],
      request: { method: 'GET', path: '/messages' },
      idPath: 'id',
      intervalMinutes: 5,
    },
  ],
};
// 1.1.0: Send takes a priority instead of a channel.
const CALL_V2 = {
  ...CALL_V1,
  version: '1.1.0',
  actions: CALL_V1.actions.map((a) =>
    a.key === 'sendMessage'
      ? {
          ...a,
          input: [
            { key: 'to', label: 'To', type: 'text', required: true },
            { key: 'text', label: 'Text', type: 'text', required: true },
            { key: 'priority', label: 'Priority', type: 'text', required: true },
          ],
        }
      : a,
  ),
};
const OFFICE = {
  connection: 'office',
  name: 'Office calls',
  connector: { key: 'team-call', name: 'Team Call', source: 'platform' },
  actions: [],
  triggers: [],
};

describe('the step panel', () => {
  it('lists apps, groups an app’s actions by domain, finds an action by search and adds it on the newest version', async () => {
    api.connectorCatalog = [{ source: 'platform', definition: CALL_V2, platformApp: true, label: 'official', publisher: 'EpochWeave' }];
    api.abilities = [OFFICE];
    open(`/w/${WS}/builder/workflow/new`);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a step after step 1' }));
    let panel = await screen.findByRole('dialog', { name: 'What happens next?' });
    expect(within(panel).getByRole('heading', { name: 'Records' })).toBeTruthy();
    fireEvent.click(await within(panel).findByRole('button', { name: /Team Call/ }));
    // The app: its trigger first, then actions by group.
    expect(await within(panel).findByRole('heading', { name: 'Triggers: Message' })).toBeTruthy();
    const headings = within(panel)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(headings).toEqual(['Triggers: Message', 'Message', 'Call']);
    fireEvent.click(within(panel).getByRole('button', { name: /All steps/ }));
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Search steps and apps' }), { target: { value: 'send message' } });
    fireEvent.click(await within(panel).findByRole('button', { name: /Send\s*Team Call › Message/ }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'What happens next?' })).toBeNull();
    });
    expect(await screen.findAllByText('Version 1.1.0')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^To/), { target: { value: '+254700000001' } });
    fireEvent.change(screen.getByLabelText(/^Text/), { target: { value: 'Hello' } });
    fireEvent.change(screen.getByLabelText(/^Priority/), { target: { value: 'high' } });
    // Triggers come from the same panel.
    fireEvent.click(screen.getByRole('button', { name: /Trigger/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
    panel = await screen.findByRole('dialog', { name: 'What starts this workflow?' });
    fireEvent.click(await within(panel).findByRole('button', { name: /Team Call/ }));
    fireEvent.click(await within(panel).findByRole('button', { name: /New message/ }));
    expect(await screen.findByText('Team Call: New message')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      const props = (
        api.calls.find((c) => c.name === 'metadata.apply')?.input as {
          changeSet: { ops: { entry: { props: { steps: Record<string, unknown>[] } } }[] };
        }
      ).changeSet.ops[0]?.entry.props;
      expect(props?.steps[1]).toEqual({
        id: 'connectorAction',
        type: 'connectorAction',
        connection: 'office',
        connector: 'team-call',
        version: '1.1.0',
        action: 'sendMessage',
        input: { to: '+254700000001', text: 'Hello', priority: 'high' },
      });
    });

  });

  it('keeps a step on its version, marks the workflow, and updates the step saying what changes', async () => {
    const steps = [
      {
        id: 'notify',
        type: 'connectorAction',
        connection: 'office',
        connector: 'team-call',
        version: '1.0.0',
        action: 'sendMessage',
        input: { to: '+254700000001', text: 'New deal', channel: '#sales' },
      },
    ];
    const meta = metadata();
    api = new FakeApi({
      ...meta,
      components: [
        ...meta.components,
        {
          id: 'workflow:custom.dealCalls',
          type: 'workflow',
          props: { name: 'Deal calls', trigger: { type: 'manual' }, steps, enabled: true },
          ownership: {},
          definedBy: 'tenant',
          propSources: {},
        },
      ],
    });
    api.capabilities = [...api.capabilities, 'useConnections'];
    api.connectorCatalog = [{ source: 'platform', definition: CALL_V2, platformApp: true, label: 'official', publisher: 'EpochWeave' }];
    api.olderConnectors = { 'team-call@1.0.0': CALL_V1 };
    api.abilities = [OFFICE];
    open(`/w/${WS}/builder/~/workflows`);
    expect(await screen.findByText('1 step to update')).toBeTruthy();
    cleanup();
    open(`/w/${WS}/builder/workflow/workflow:custom.dealCalls`);
    fireEvent.click(await screen.findByRole('button', { name: /Team Call: Send/ }));
    expect(await screen.findByText('1.1.0 available')).toBeTruthy();
    // It still shows the old version's inputs.
    expect(await screen.findByLabelText(/^Channel/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Update this step' }));
    const dialog = await screen.findByRole('dialog', { name: /Update to Team Call 1.1.0/ });
    expect(within(dialog).getByText('New inputs: Priority')).toBeTruthy();
    expect(within(dialog).getByText(/Inputs it no longer takes.*: Channel/)).toBeTruthy();
    expect(within(dialog).getByText('Fill in Priority after updating.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Update this step' }));
    expect(await screen.findByLabelText(/^Priority/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Channel/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      const props = (
        api.calls.find((c) => c.name === 'metadata.apply')?.input as {
          changeSet: { ops: { entry: { props: { steps: Record<string, unknown>[] } } }[] };
        }
      ).changeSet.ops[0]?.entry.props;
      expect(props?.steps[0]).toMatchObject({ version: '1.1.0', input: { to: '+254700000001', text: 'New deal' } });
      expect((props?.steps[0]?.['input'] as Record<string, unknown>)['channel']).toBeUndefined();
    });
  });
});
