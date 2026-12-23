/**
 * The API end to end, in-process: sign up, customize the workspace through a command, store and
 * read records through REST, GraphQL and MCP, and check permissions and errors.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { SecretBox } from '@ew/platform/secrets';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createApp } from '../src/http/create-app';
import { createPlatform, type Platform } from '@ew/runtime/server';

let t: TestDatabase;
let platform: Platform;
let app: NestFastifyApplication;
const registryDir = fileURLToPath(new URL('../../../modules/', import.meta.url));
const PASS = 'a long and memorable passphrase';

async function call(
  method: 'GET' | 'POST',
  url: string,
  body?: unknown,
  token?: string,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  return { status: res.statusCode, json: res.body === '' ? {} : (JSON.parse(res.body) as Record<string, unknown>) };
}

let owner: { token: string; workspaceId: string };

beforeAll(async () => {
  t = await createTestDatabase();
  const owner_ = t.db.owner.options as { connectionString: string };
  const app_ = t.db.app.options as { connectionString: string };
  platform = await createPlatform({
    ownerUrl: owner_.connectionString,
    appUrl: app_.connectionString,
    registryDir,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-api-test-${randomBytes(6).toString('hex')}`,
    },
  });
  app = await createApp(platform, { AUTH_RATE_LIMIT: 100 }, () => undefined);
  const r = await call('POST', '/v1/auth/sign-up', {
    email: 'owner@api.test',
    password: PASS,
    displayName: 'Owner',
    workspaceName: 'API test',
  });
  owner = { token: String(r.json['token']), workspaceId: String(r.json['workspaceId']) };
});
afterAll(async () => {
  await app.close();
  await platform.close();
  await t.drop();
});

const ws = (path: string): string => `/v1/workspaces/${owner.workspaceId}/${path}`;

describe('API', () => {
  it('is healthy and needs a session for workspace routes', async () => {
    expect((await call('GET', '/health/ready')).status).toBe(200);
    expect((await call('POST', ws('commands/records.list'), { object: 'custom.task' })).json['code']).toBe('UNAUTHENTICATED');
  });

  it('customizes the workspace, stores records and reads them through REST, GraphQL and MCP', async () => {
    const apply = await call(
      'POST',
      ws('commands/metadata.apply'),
      {
        expectedVersion: 0,
        changeSet: {
          title: 'Tasks',
          source: 'ai',
          ops: [
            {
              op: 'upsertEntry',
              entry: {
                op: 'define',
                id: 'object:custom.task',
                type: 'object',
                props: { key: 'custom.task', labelSingular: 'Task', labelPlural: 'Tasks' },
              },
            },
            {
              op: 'upsertEntry',
              entry: {
                op: 'define',
                id: 'field:custom.task.title',
                type: 'field',
                props: { object: 'custom.task', key: 'title', type: 'text', label: 'Title', required: true },
              },
            },
            {
              op: 'upsertEntry',
              entry: {
                op: 'define',
                id: 'field:custom.task.cost',
                type: 'field',
                props: { object: 'custom.task', key: 'cost', type: 'money', label: 'Cost' },
              },
            },
          ],
        },
      },
      owner.token,
    );
    expect(apply.status).toBe(200);

    const created = await call(
      'POST',
      ws('commands/records.create'),
      { object: 'custom.task', values: { title: 'Paint', cost: { amount: '99.90', currency: 'KES' } } },
      owner.token,
    );
    expect(created.status).toBe(200);
    const id = (created.json['result'] as { id: string }).id;

    const gql = await call(
      'POST',
      ws('graphql'),
      { query: `{ customTaskList { records { id title cost { amount currency } } } customTask(id: "${id}") { title } }` },
      owner.token,
    );
    expect(gql.json['data']).toEqual({
      customTaskList: { records: [{ id, title: 'Paint', cost: { amount: '99.9', currency: 'KES' } }] },
      customTask: { title: 'Paint' },
    });

    const tools = await call('POST', ws('mcp'), { jsonrpc: '2.0', id: 1, method: 'tools/list' }, owner.token);
    expect((tools.json['result'] as { tools: { name: string }[] }).tools.map((x) => x.name)).toContain('records_create');
    const viaMcp = await call(
      'POST',
      ws('mcp'),
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'records_create', arguments: { object: 'custom.task', values: { title: 'Sand' } } },
      },
      owner.token,
    );
    expect((viaMcp.json['result'] as { isError?: boolean }).isError).toBeUndefined();
    const bad = await call(
      'POST',
      ws('mcp'),
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'records_create', arguments: { object: 'custom.task', values: {} } } },
      owner.token,
    );
    expect((bad.json['result'] as { isError: boolean; content: { text: string }[] }).content[0]?.text).toMatch(
      /^VALIDATION_FAILED: .*title is required/,
    );
  });

  it('maps errors to statuses and never leaks internals', async () => {
    expect(
      (await call('POST', ws('commands/records.get'), { object: 'custom.task', id: '00000000-0000-7000-8000-000000000999' }, owner.token))
        .status,
    ).toBe(404);
    expect((await call('POST', ws('commands/nope.never'), {}, owner.token)).status).toBe(404);
    expect((await call('POST', ws('commands/records.create'), { object: 'custom.task' }, owner.token)).status).toBe(422);
  });

  it('roles and sharing: a viewer reads; a custom role sees only its own and shared records; strangers see nothing', async () => {
    const join = async (email: string, role: string): Promise<string> => {
      const inv = await call('POST', ws('commands/members.invite'), { email, role }, owner.token);
      expect(inv.status).toBe(200);
      const s = await call('POST', '/v1/auth/sign-up', { email, password: PASS, displayName: email, workspaceName: email });
      const token = String(s.json['token']);
      expect(
        (await call('POST', '/v1/auth/invitations/accept', { token: (inv.json['result'] as { token: string }).token }, token)).status,
      ).toBe(200);
      return token;
    };
    const vtoken = await join('viewer@api.test', 'viewer');
    expect((await call('POST', ws('commands/records.list'), { object: 'custom.task' }, vtoken)).status).toBe(200);
    expect(
      (await call('POST', ws('commands/records.create'), { object: 'custom.task', values: { title: 'x' } }, vtoken)).json['code'],
    ).toBe('FORBIDDEN');
    expect(
      (
        await call(
          'POST',
          ws('commands/metadata.apply'),
          { expectedVersion: 1, changeSet: { title: 'x', source: 'user', ops: [] } },
          vtoken,
        )
      ).json['code'],
    ).toBe('FORBIDDEN');

    // What the app needs to draw itself: metadata after layering, and what this person may do.
    const ownerMeta = (await call('POST', ws('commands/metadata.resolved'), {}, owner.token)).json['result'] as {
      version: number;
      components: { id: string; type: string; definedBy: string; propSources: Record<string, string> }[];
      tenantEntries: unknown[];
    };
    expect(ownerMeta.version).toBe(1);
    const title = ownerMeta.components.find((c) => c.id === 'field:custom.task.title');
    expect(title).toMatchObject({ type: 'field', definedBy: 'tenant', propSources: { label: 'tenant' } });
    expect(ownerMeta.tenantEntries).toHaveLength(3);
    const viewerMeta = (await call('POST', ws('commands/metadata.resolved'), {}, vtoken)).json['result'] as {
      components: { type: string }[];
      tenantEntries: unknown[];
    };
    expect(viewerMeta.components.map((c) => c.type).sort()).toEqual(['field', 'field', 'object']);
    expect(viewerMeta.tenantEntries).toEqual([]);
    expect((await call('POST', ws('commands/workspace.myAccess'), {}, vtoken)).json['result']).toEqual({ capabilities: [], canCreate: [] });
    expect((await call('POST', ws('commands/workspace.myAccess'), {}, owner.token)).json['result']).toEqual({
      capabilities: ['manageMetadata', 'manageMembers', 'manageRoles', 'manageConnections', 'manageViews'],
      canCreate: ['custom.task'],
    });

    const defined = await call(
      'POST',
      ws('commands/roles.define'),
      {
        role: {
          key: 'contractor',
          label: 'Contractor',
          grants: { objects: { 'custom.task': { read: 'own', create: true, update: 'own' } } },
        },
      },
      owner.token,
    );
    expect(defined.status).toBe(200);
    const ctoken = await join('contractor@api.test', 'contractor');
    const own = await call('POST', ws('commands/records.create'), { object: 'custom.task', values: { title: 'Mine' } }, ctoken);
    expect(own.status).toBe(200);
    const titles = async (): Promise<unknown[]> =>
      (
        (await call('POST', ws('commands/records.list'), { object: 'custom.task' }, ctoken)).json['result'] as {
          records: { values: { title: string } }[];
        }
      ).records
        .map((r) => r.values.title)
        .sort();
    expect(await titles()).toEqual(['Mine']);
    const all = (await call('POST', ws('commands/records.list'), { object: 'custom.task' }, owner.token)).json['result'] as {
      records: { id: string; values: { title: string } }[];
    };
    const paint = all.records.find((r) => r.values.title === 'Paint');
    expect(paint).toBeDefined();
    expect((await call('POST', ws('commands/records.get'), { object: 'custom.task', id: paint?.id }, ctoken)).status).toBe(404);
    const me = (await call('GET', '/v1/auth/me', undefined, ctoken)).json['user'] as { id: string };
    expect(
      (
        await call(
          'POST',
          ws('commands/records.share'),
          { object: 'custom.task', id: paint?.id, with: { type: 'user', id: me.id }, level: 'viewer' },
          owner.token,
        )
      ).status,
    ).toBe(200);
    expect(await titles()).toEqual(['Mine', 'Paint']);
    expect((await call('POST', ws('graphql'), { query: '{ customTaskList { records { title } } }' }, ctoken)).json['data']).toEqual({
      customTaskList: { records: expect.arrayContaining([{ title: 'Mine' }, { title: 'Paint' }]) as unknown },
    });
    expect(
      (
        await call(
          'POST',
          ws('commands/records.update'),
          { object: 'custom.task', id: paint?.id, version: 1, values: { title: 'Mine now' } },
          ctoken,
        )
      ).json['code'],
    ).toBe('FORBIDDEN');

    const stranger = await call('POST', '/v1/auth/sign-up', {
      email: 'stranger@api.test',
      password: PASS,
      displayName: 'S',
      workspaceName: 'S',
    });
    expect((await call('POST', ws('commands/records.list'), { object: 'custom.task' }, String(stranger.json['token']))).json['code']).toBe(
      'FORBIDDEN',
    );
    expect((await call('POST', ws('commands/members.invite'), { email: 'boss2@api.test', role: 'owner' }, vtoken)).json['code']).toBe(
      'FORBIDDEN',
    );
  });

  it('views: personal views stay private; workspace views need manageViews and become metadata', async () => {
    const inv = await call('POST', ws('commands/members.invite'), { email: 'member@views.test', role: 'member' }, owner.token);
    const s = await call('POST', '/v1/auth/sign-up', { email: 'member@views.test', password: PASS, displayName: 'M', workspaceName: 'M' });
    const mtoken = String(s.json['token']);
    await call('POST', '/v1/auth/invitations/accept', { token: (inv.json['result'] as { token: string }).token }, mtoken);
    const view = (name: string): Record<string, unknown> => ({
      object: 'custom.task',
      name,
      kind: 'table',
      elements: [{ id: 'title', field: 'title' }],
      filter: [{ field: 'title', op: 'contains', value: 'Paint' }],
    });

    const mine = await call('POST', ws('commands/views.save'), { visibility: 'personal', props: view('My paint jobs') }, mtoken);
    expect(mine.status).toBe(200);
    const list = async (
      token: string,
    ): Promise<{ canManage: boolean; workspace: { id: string }[]; personal: { props: { name: string } }[]; metadataVersion: number }> =>
      (await call('POST', ws('commands/views.list'), { object: 'custom.task' }, token)).json['result'] as never;
    expect((await list(mtoken)).personal.map((v) => v.props.name)).toEqual(['My paint jobs']);
    expect((await list(owner.token)).personal).toEqual([]);
    const id = (mine.json['result'] as { id: string }).id;
    expect((await call('POST', ws('commands/views.remove'), { visibility: 'personal', id }, owner.token)).json['code']).toBe('NOT_FOUND');
    expect(
      (await call('POST', ws('commands/views.save'), { visibility: 'personal', props: { ...view('x'), kind: 'nonsense' } }, mtoken)).json[
        'code'
      ],
    ).toBe('VALIDATION_FAILED');

    const m = await list(mtoken);
    expect(m.canManage).toBe(false);
    expect(
      (
        await call(
          'POST',
          ws('commands/views.save'),
          { visibility: 'workspace', id: 'view:custom.task.paint', props: view('Paint'), expectedVersion: m.metadataVersion },
          mtoken,
        )
      ).json['code'],
    ).toBe('FORBIDDEN');
    const o = await list(owner.token);
    expect(o.canManage).toBe(true);
    const saved = await call(
      'POST',
      ws('commands/views.save'),
      { visibility: 'workspace', id: 'view:custom.task.paint', props: view('Paint'), expectedVersion: o.metadataVersion },
      owner.token,
    );
    expect(saved.status).toBe(200);
    expect((await list(mtoken)).workspace.map((v) => v.id)).toEqual(['view:custom.task.paint']);
    const history = (await call('POST', ws('commands/metadata.history'), {}, owner.token)).json['result'] as { title: string }[];
    expect(history.at(-1)?.title).toBe('Save view Paint');
    expect(
      (await call('POST', ws('commands/records.count'), { object: 'custom.task', search: 'paint' }, mtoken)).json['result'],
    ).toMatchObject({
      total: expect.any(Number) as unknown,
    });
    expect(
      (
        await call(
          'POST',
          ws('commands/views.remove'),
          { visibility: 'workspace', id: 'view:custom.task.paint', expectedVersion: (await list(owner.token)).metadataVersion },
          owner.token,
        )
      ).status,
    ).toBe(200);
    expect((await list(mtoken)).workspace).toEqual([]);
  });

  it('agents use MCP with their own token, limited to their role and their person', async () => {
    const created = await call('POST', ws('commands/agents.create'), { name: 'Claude', role: 'viewer' }, owner.token);
    expect(created.status).toBe(200);
    const agentToken = (created.json['result'] as { token: string }).token;
    expect(agentToken.startsWith('ewa_')).toBe(true);
    const mcp = (id: number, method: string, params?: unknown) =>
      call('POST', ws('mcp'), { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }, agentToken);
    const list = await mcp(1, 'tools/call', { name: 'records_list', arguments: { object: 'custom.task' } });
    expect((list.json['result'] as { isError?: boolean }).isError).toBeUndefined();
    const write = await mcp(2, 'tools/call', {
      name: 'records_create',
      arguments: { object: 'custom.task', values: { title: 'By agent' } },
    });
    expect((write.json['result'] as { content: { text: string }[] }).content[0]?.text).toMatch(/^FORBIDDEN/);
    expect(
      (await mcp(3, 'tools/call', { name: 'agents_create', arguments: { name: 'child', role: 'owner' } })).json['result'],
    ).toMatchObject({ isError: true });
    const other = await call('POST', '/v1/auth/sign-up', {
      email: 'agentless@api.test',
      password: PASS,
      displayName: 'X',
      workspaceName: 'X',
    });
    expect(
      (
        await call(
          'POST',
          `/v1/workspaces/${String(other.json['workspaceId'])}/commands/records.list`,
          { object: 'custom.task' },
          agentToken,
        )
      ).status,
    ).toBe(403);
    const agentId = (created.json['result'] as { agent: { id: string } }).agent.id;
    expect((await call('POST', ws('commands/agents.revoke'), { agentId }, owner.token)).status).toBe(200);
    expect((await mcp(4, 'ping')).status).toBe(401);
  });

  it('status flows: defined as metadata, guarded by models, limited to roles, changed only by transitions', async () => {
    const def = (id: string, type: string, props: Record<string, unknown>) => ({
      op: 'upsertEntry',
      entry: { op: 'define', id, type, props },
    });
    const field = (key: string, type: string) =>
      def(`field:custom.request.${key}`, 'field', { object: 'custom.request', key, type, label: key });
    const history = (await call('POST', ws('commands/metadata.history'), {}, owner.token)).json['result'] as { version: number }[];
    const current = Math.max(0, ...history.map((h) => h.version));
    const apply = await call(
      'POST',
      ws('commands/metadata.apply'),
      {
        expectedVersion: current,
        changeSet: {
          title: 'Purchase requests',
          source: 'ai',
          ops: [
            def('object:custom.request', 'object', { key: 'custom.request', labelSingular: 'Request', labelPlural: 'Requests' }),
            field('title', 'text'),
            field('reason', 'longText'),
            field('amount', 'money'),
            field('status', 'status'),
            def('model:custom.requestReady', 'model', {
              name: 'Ready to submit',
              object: 'custom.request',
              purpose: 'validation',
              on: 'manual',
              elements: [
                { id: 'i', kind: 'input', name: 'reason', type: 'text' },
                { id: 'c', kind: 'check', name: 'hasReason', formula: 'NOT ISBLANK(reason)', message: 'Say why you need it' },
              ],
            }),
            def('model:custom.requestSave', 'model', {
              name: 'Request rules',
              object: 'custom.request',
              purpose: 'validation',
              on: 'save',
              elements: [
                { id: 'i', kind: 'input', name: 'amount', type: 'money' },
                {
                  id: 'c',
                  kind: 'check',
                  name: 'positive',
                  formula: 'ISBLANK(amount) OR amount > MONEY(0, CURRENCY(amount))',
                  message: 'The amount must be positive',
                },
              ],
            }),
            def('flow:custom.request', 'flow', {
              object: 'custom.request',
              name: 'Approval',
              initial: 'draft',
              states: {
                draft: { on: { submit: { target: 'submitted', guard: 'model:custom.requestReady' } } },
                submitted: { on: { approve: { target: 'approved', roles: ['approver'] } } },
                approved: { type: 'final' },
              },
            }),
          ],
        },
      },
      owner.token,
    );
    expect(apply.json).toMatchObject({ result: {} });

    // A broken flow never reaches the workspace.
    const broken = await call(
      'POST',
      ws('commands/metadata.check'),
      {
        changeSet: {
          title: 'x',
          source: 'user',
          ops: [
            def('flow:custom.request', 'flow', {
              object: 'custom.request',
              field: 'title',
              name: 'Bad',
              initial: 'nope',
              states: { a: { on: { go: { target: 'b' } } } },
            }),
          ],
        },
      },
      owner.token,
    );
    expect((broken.json['result'] as { issues: { code: string }[] }).issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['FLOW_INVALID']),
    );

    expect(
      (
        await call(
          'POST',
          ws('commands/records.create'),
          { object: 'custom.request', values: { title: 'Bad', amount: { amount: '-1', currency: 'KES' } } },
          owner.token,
        )
      ).json['code'],
    ).toBe('VALIDATION_FAILED');
    const created = await call(
      'POST',
      ws('commands/records.create'),
      { object: 'custom.request', values: { title: 'Chairs', amount: { amount: '300', currency: 'KES' } } },
      owner.token,
    );
    const rec = created.json['result'] as { id: string; version: number; values: { status: string } };
    expect(rec.values.status).toBe('draft');
    expect(
      (
        await call(
          'POST',
          ws('commands/records.update'),
          { object: 'custom.request', id: rec.id, version: 1, values: { status: 'approved' } },
          owner.token,
        )
      ).json['code'],
    ).toBe('VALIDATION_FAILED');

    const options = await call('POST', ws('commands/records.transitions'), { object: 'custom.request', id: rec.id }, owner.token);
    expect(options.json['result']).toEqual([
      { field: 'status', event: 'submit', from: 'draft', to: 'submitted', allowed: false, reasons: ['Say why you need it'] },
    ]);
    await call(
      'POST',
      ws('commands/records.update'),
      { object: 'custom.request', id: rec.id, version: 1, values: { reason: 'The team grew' } },
      owner.token,
    );
    const submitted = await call(
      'POST',
      ws('commands/records.transition'),
      { object: 'custom.request', id: rec.id, version: 2, event: 'submit' },
      owner.token,
    );
    expect((submitted.json['result'] as { values: { status: string } }).values.status).toBe('submitted');
    expect(
      (
        await call(
          'POST',
          ws('commands/records.transition'),
          { object: 'custom.request', id: rec.id, version: 3, event: 'approve' },
          owner.token,
        )
      ).json['code'],
    ).toBe('FORBIDDEN');

    await call(
      'POST',
      ws('commands/roles.define'),
      { role: { key: 'approver', label: 'Approver', grants: { objects: { '*': { read: 'all', update: 'all' } } } } },
      owner.token,
    );
    const inv = await call('POST', ws('commands/members.invite'), { email: 'approver@api.test', role: 'approver' }, owner.token);
    const ap = await call('POST', '/v1/auth/sign-up', { email: 'approver@api.test', password: PASS, displayName: 'A', workspaceName: 'A' });
    const atoken = String(ap.json['token']);
    await call('POST', '/v1/auth/invitations/accept', { token: (inv.json['result'] as { token: string }).token }, atoken);
    const approved = await call(
      'POST',
      ws('commands/records.transition'),
      { object: 'custom.request', id: rec.id, version: 3, event: 'approve' },
      atoken,
    );
    expect((approved.json['result'] as { values: { status: string } }).values.status).toBe('approved');
    expect(
      (await call('POST', ws('commands/records.transitions'), { object: 'custom.request', id: rec.id }, atoken)).json['result'],
    ).toEqual([]);

    const events = await platform.db.owner.query<{ payload: { transition: unknown } }>(
      "SELECT payload FROM ew.outbox WHERE type = 'record.transitioned' ORDER BY occurred_at",
    );
    expect(events.rows.map((r) => r.payload.transition)).toEqual([
      { field: 'status', event: 'submit', from: 'draft', to: 'submitted' },
      { field: 'status', event: 'approve', from: 'submitted', to: 'approved' },
    ]);
  });

  it('webhooks: a request signed over the exact body starts a run; anything else is refused', async () => {
    const history = (await call('POST', ws('commands/metadata.history'), {}, owner.token)).json['result'] as { version: number }[];
    const applied = await call(
      'POST',
      ws('commands/metadata.apply'),
      {
        expectedVersion: Math.max(0, ...history.map((h) => h.version)),
        changeSet: {
          title: 'Shop orders',
          source: 'user',
          ops: [
            {
              op: 'upsertEntry',
              entry: {
                op: 'define',
                id: 'workflow:custom.shop',
                type: 'workflow',
                props: {
                  name: 'Shop orders',
                  trigger: { type: 'webhook', path: 'shop', fields: { ref: 'text' } },
                  steps: [
                    { id: 'mk', type: 'recordCreate', object: 'custom.task', values: { title: { $formula: '"Shop " & payload.ref' } } },
                  ],
                },
              },
            },
          ],
        },
      },
      owner.token,
    );
    expect(applied.status).toBe(200);
    const { secret } = (await call('POST', ws('commands/workflows.webhookSecret'), { workflow: 'workflow:custom.shop' }, owner.token)).json[
      'result'
    ] as { secret: string };
    const hook = async (body: string, signWith: string, ts = String(Date.now())) => {
      const res = await app
        .getHttpAdapter()
        .getInstance()
        .inject({
          method: 'POST',
          url: `/v1/hooks/${owner.workspaceId}/shop`,
          payload: body,
          headers: {
            'content-type': 'application/json',
            'x-ew-timestamp': ts,
            'x-ew-signature': `sha256=${createHmac('sha256', signWith).update(`${ts}.${body}`).digest('hex')}`,
          },
        });
      return { status: res.statusCode, json: JSON.parse(res.body) as Record<string, unknown> };
    };
    // Spacing is part of what is signed: the raw body is checked, not a re-serialised one.
    const body = '{ "ref" : "S-1" }';
    const ok = await hook(body, secret);
    expect(ok.status).toBe(202);
    expect(ok.json).toMatchObject({ duplicate: false });
    expect((await hook(body, 'not the secret')).status).toBe(401);
    expect((await hook(body, secret, String(Date.now() - 3_600_000))).status).toBe(401);
    await platform.workflows.tick();
    const tasks = (await call('POST', ws('commands/records.list'), { object: 'custom.task' }, owner.token)).json['result'] as {
      records: { values: { title: string } }[];
    };
    expect(tasks.records.map((r) => r.values.title)).toContain('Shop S-1');
  });

  it('rate-limits repeated sign-in attempts', async () => {
    const strict = await createApp(platform, { AUTH_RATE_LIMIT: 5 }, () => undefined);
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await strict
        .getHttpAdapter()
        .getInstance()
        .inject({ method: 'POST', url: '/v1/auth/sign-in', payload: { email: 'owner@api.test', password: 'wrong wrong wrong' } });
      statuses.push(res.statusCode);
    }
    await strict.close();
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[6]).toBe(429);
  });
});
