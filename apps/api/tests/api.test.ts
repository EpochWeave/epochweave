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
import { composerCommands } from '@ew/composer/interview';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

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
/** Answers the scripted model gives, in order. */
const script: unknown[] = [];

beforeAll(async () => {
  t = await createTestDatabase();
  platform = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    // Model calls get the next scripted answer (see the composer test).
    aiModel: (call) => {
      const next = script.shift();
      if (next === undefined) return Promise.reject(new Error(`No scripted answer for ${call.schemaName}`));
      return Promise.resolve({ json: next, usage: { inputTokens: 10, outputTokens: 5 } });
    },
    commands: (services) => composerCommands(services),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-api-test-${randomBytes(6).toString('hex')}`,
    },
  });
  app = await createApp(platform, { AUTH_RATE_LIMIT: 100, WEB_URL: 'http://web.test' }, () => undefined);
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
      /^VALIDATION_FAILED: Title is required/,
    );
  });

  it('a new owner can use owner commands at once, even while another process is applying access changes', async () => {
    // Hold the access queue's turn, as a busy worker would, and let go shortly after sign-up starts.
    const holder = await t.owner.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT pg_advisory_xact_lock(7465747)');
    const signUps = [1, 2, 3].map((i) =>
      call('POST', '/v1/auth/sign-up', { email: `busy${String(i)}@api.test`, password: PASS, displayName: 'B', workspaceName: 'Busy' }),
    );
    setTimeout(() => {
      void holder.query('COMMIT').then(() => {
        holder.release();
      });
    }, 150);
    for (const r of await Promise.all(signUps)) {
      expect(r.status).toBe(201);
      const listed = await call(
        'POST',
        `/v1/workspaces/${String(r.json['workspaceId'])}/commands/connections.list`,
        {},
        String(r.json['token']),
      );
      expect(listed.status).toBe(200);
    }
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
    expect((await call('POST', ws('commands/workspace.myAccess'), {}, vtoken)).json['result']).toEqual({
      capabilities: [],
      canCreate: [],
      closed: [],
      hidden: {},
    });
    expect((await call('POST', ws('commands/workspace.myAccess'), {}, owner.token)).json['result']).toEqual({
      capabilities: ['manageMetadata', 'manageMembers', 'manageRoles', 'manageConnections', 'manageViews', 'useConnections'],
      canCreate: ['custom.task'],
      closed: [],
      hidden: {},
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

  it('a list goes on page after page to its last record, in any order', async () => {
    const read = async (input: Record<string, unknown>) =>
      (await call('POST', ws('commands/records.list'), { object: 'custom.task', ...input }, owner.token)).json['result'] as {
        records: { id: string }[];
        next?: string;
      };
    const long = 'A title long enough to make the marker of its page long too. '.repeat(4);
    for (const n of [1, 2, 3])
      await call('POST', ws('commands/records.create'), { object: 'custom.task', values: { title: `${long}${String(n)}` } }, owner.token);
    for (const input of [{}, { sort: [{ field: 'title', direction: 'desc' }] }]) {
      const whole = (await read({ ...input, limit: 500 })).records.map((r) => r.id);
      expect(whole.length).toBeGreaterThan(3);
      const paged: string[] = [];
      let after: string | undefined;
      do {
        const page = await read({ ...input, limit: 2, ...(after !== undefined ? { after } : {}) });
        paged.push(...page.records.map((r) => r.id));
        after = page.next;
      } while (after !== undefined);
      expect(paged).toEqual(whole);
    }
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
    // It is offered what a viewer can do, and what it calls all the same is refused.
    const offered = ((await mcp(5, 'tools/list')).json['result'] as { tools: { name: string }[] }).tools.map((x) => x.name);
    expect(offered).toEqual(expect.arrayContaining(['records_list', 'records_get', 'reports_run']));
    for (const no of ['records_create', 'records_delete', 'metadata_apply', 'agents_create', 'me_preferences'])
      expect(offered).not.toContain(no);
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

  it('works with the official MCP client, as AI apps connect', async () => {
    await app.listen(0, '127.0.0.1');
    const client = new Client({ name: 'an AI app', version: '1.0.0' });
    const errors: string[] = [];
    client.onerror = (e) => {
      errors.push(e.message);
    };
    const requestInit = { headers: { authorization: `Bearer ${owner.token}` } };
    await client.connect(new StreamableHTTPClientTransport(new URL(`${await app.getUrl()}${ws('mcp')}`), { requestInit }));
    const { tools } = await client.listTools();
    expect(tools.find((x) => x.name === 'views_save')?.inputSchema.type).toBe('object');
    expect(tools.find((x) => x.name === 'records_delete')?.annotations).toMatchObject({ destructiveHint: true });
    const read = await client.callTool({ name: 'records_list', arguments: { object: 'custom.task' } });
    expect(read.isError).toBeUndefined();
    const refused = await client.callTool({ name: 'records_list', arguments: { object: 'no.such' } });
    expect(refused.isError).toBe(true);
    await client.close();
    expect(errors).toEqual([]);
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

    const events = await t.owner.query<{ payload: { transition: unknown } }>(
      "SELECT payload FROM ew.outbox WHERE type = 'record.transitioned' ORDER BY occurred_at",
    );
    expect(events.rows.map((r) => r.payload.transition)).toEqual([
      { field: 'status', event: 'submit', from: 'draft', to: 'submitted' },
      { field: 'status', event: 'approve', from: 'submitted', to: 'approved' },
    ]);
  });

  it('connector triggers: a service posts to the secret address; checks are answered and events start runs', async () => {
    const definition = {
      schema: 1,
      key: 'shop-events',
      version: '1.0.0',
      name: 'Shop events',
      summary: 'Orders from a shop',
      baseUrl: 'https://shop.example.test',
      auth: { type: 'none' },
      triggers: [
        {
          key: 'order',
          name: 'New order',
          kind: 'webhook',
          idPath: 'id',
          event: { path: 'type', equals: 'order' },
          respond: { when: { path: 'type', equals: 'url_verification' }, body: { challenge: '{{body.challenge}}' } },
          output: [{ key: 'ref', label: 'Reference' }],
        },
      ],
    };
    // Workspace connectors are off unless EpochWeave turns them on for the workspace (ADR 0039).
    expect((await call('POST', ws('commands/connectors.save'), { definition }, owner.token)).status).toBe(403);
    await t.db.systemDb
      .insertInto('ew.workspace_switches')
      .values({ tenant_id: owner.workspaceId, key: 'workspaceConnectors', enabled: true, updated_at: new Date(), updated_by: null })
      .execute();
    await new Promise((r) => setTimeout(r, 10_100));
    expect((await call('POST', ws('commands/connectors.save'), { definition }, owner.token)).status).toBe(200);
    const defined = await call(
      'POST',
      ws('commands/connections.define'),
      { connection: { key: 'shopEvents', kind: 'connector', name: 'Shop', config: { connector: 'shop-events', source: 'workspace' } } },
      owner.token,
    );
    expect(defined.status).toBe(200);
    const history = (await call('POST', ws('commands/metadata.history'), {}, owner.token)).json['result'] as { version: number }[];
    const saved = await call(
      'POST',
      ws('commands/workflows.save'),
      {
        key: 'shopOrders',
        workflow: {
          name: 'Shop orders from the connector',
          trigger: { type: 'connector', connection: 'shopEvents', trigger: 'order', fields: { ref: 'text' } },
          steps: [{ id: 'mk', type: 'recordCreate', object: 'custom.task', values: { title: { $formula: '"Order " & payload.ref' } } }],
        },
      },
      owner.token,
    );
    expect(saved.status).toBe(200);
    expect(history.length).toBeGreaterThan(0);
    const { path } = (await call('POST', ws('commands/workflows.connectorHook'), { workflow: 'workflow:custom.shopOrders' }, owner.token))
      .json['result'] as { path: string };
    const post = async (url: string, payload: string, type = 'application/json') => {
      const res = await app
        .getHttpAdapter()
        .getInstance()
        .inject({ method: 'POST', url, payload, headers: { 'content-type': type } });
      return { status: res.statusCode, json: JSON.parse(res.body) as Record<string, unknown> };
    };
    expect(await post(path, JSON.stringify({ type: 'url_verification', challenge: 'c-1' }))).toEqual({
      status: 200,
      json: { challenge: 'c-1' },
    });
    expect(await post(path, JSON.stringify({ type: 'order', id: 'o-1', ref: 'A17' }))).toEqual({
      status: 202,
      json: { started: 1, repeated: 0 },
    });
    expect(await post(path, 'type=order&id=o-1&ref=A17', 'application/x-www-form-urlencoded')).toEqual({
      status: 202,
      json: { started: 0, repeated: 1 },
    });
    expect((await post(path.replace(/ct_[^/]+$/, 'ct_aaaaaaaaaaaaaaaaaaaaaaaa'), '{}')).status).toBe(404);
  }, 30_000);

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

  it('composer: interview, draft, preview with scenario tests, refuse a failing build, then build and use it', async () => {
    const run = (name: string, input: unknown, token = owner.token) => call('POST', ws(`commands/${name}`), input, token);
    expect((await run('ai.status', {})).json['result']).toEqual({ configured: true });

    script.push({
      summary: 'Leases of rental units to tenants.',
      questions: [
        {
          id: 'deposit',
          question: 'Do you take a deposit?',
          why: 'It decides whether leases hold a deposit amount',
          suggestedAnswer: 'Yes, one month of rent',
        },
      ],
    });
    const interview = await run('composer.interview', { description: 'We rent out flats in Nairobi and track leases and tenants.' });
    expect(interview.json['result']).toMatchObject({ questions: [{ id: 'deposit' }] });

    const blueprint = {
      summary: 'Leases of rental units to tenants.',
      objects: [
        {
          name: 'Rental',
          plural: 'Rentals',
          fields: [
            { name: 'Unit', type: 'text', required: true },
            { name: 'Monthly rent', type: 'money', currency: 'KES', required: true },
            { name: 'Deposit', type: 'money', currency: 'KES' },
            { name: 'Tenant', type: 'relation', linksTo: 'Renter' },
            { name: 'Lease start', type: 'date' },
            { name: 'Keys handed at', type: 'datetime' },
          ],
          statusFlow: {
            name: 'Rental stages',
            start: 'Draft',
            states: [{ name: 'Draft' }, { name: 'Signed' }, { name: 'Ended', final: true }],
            moves: [
              { name: 'Sign', from: 'Draft', to: 'Signed' },
              { name: 'End', from: 'Signed', to: 'Ended' },
            ],
          },
          rules: [
            {
              name: 'Rent above zero',
              conditions: [{ field: 'Monthly rent', is: 'greater', value: 0 }],
              message: 'Rent must be more than zero',
            },
            {
              name: 'Deposit before signing',
              move: 'Sign',
              conditions: [{ field: 'Deposit', is: 'filled' }],
              message: 'Take the deposit before signing',
            },
            {
              name: 'No blacklisted renters',
              conditions: [{ field: 'Tenant.Blacklisted', is: 'notEqual', value: true }],
              message: 'This renter cannot rent',
            },
            {
              name: 'Big deposits need a unit',
              when: [{ field: 'Deposit', is: 'greater', value: 200000 }],
              conditions: [{ field: 'Unit', is: 'filled' }],
              message: 'Say which unit a big deposit is for',
            },
            {
              name: 'Keys on or after the start',
              conditions: [{ field: 'Keys handed at', is: 'greaterOrEqual', otherField: 'Lease start' }],
              message: 'Hand over the keys on or after the lease start',
            },
            {
              name: 'Guarantor in good standing',
              conditions: [{ field: 'Tenant.Guarantor.Blacklisted', is: 'notEqual', value: true }],
              message: "This renter's guarantor is blacklisted",
            },
            {
              name: 'One lease per unit',
              conditions: [{ count: { of: 'Rentals', where: [{ field: 'Unit', is: 'equal', thisField: 'Unit' }] }, is: 'equal', value: 0 }],
              message: 'This unit already has a lease',
            },
          ],
        },
        {
          name: 'Renter',
          plural: 'Renters',
          fields: [
            { name: 'Full name', type: 'text', required: true },
            { name: 'Phone', type: 'phone' },
            { name: 'Blacklisted', type: 'boolean' },
            { name: 'Guarantor', type: 'relation', linksTo: 'Renter' },
          ],
        },
      ],
      scenarios: [
        {
          name: 'A lease is signed, then ended',
          steps: [
            { do: 'create', object: 'Renter', as: 'amani', values: { 'Full name': 'Amani Otieno' } },
            { do: 'create', object: 'Rental', as: 'flat', values: { Unit: '4B', 'Monthly rent': 85000, Tenant: 'amani' } },
            { do: 'cannotMove', record: 'flat', move: 'End' },
            { do: 'cannotMove', record: 'flat', move: 'Sign' },
            { do: 'update', record: 'flat', values: { Deposit: 85000 } },
            { do: 'move', record: 'flat', move: 'Sign' },
            { do: 'move', record: 'flat', move: 'End' },
            { do: 'check', record: 'flat', field: 'Status', equals: 'Ended' },
          ],
        },
        {
          name: 'Blacklisted renters cannot rent',
          steps: [
            { do: 'create', object: 'Renter', as: 'zed', values: { 'Full name': 'Zed', Blacklisted: true } },
            { do: 'cannotCreate', object: 'Rental', as: 'no', values: { Unit: '6D', 'Monthly rent': 50000, Tenant: 'zed' } },
          ],
        },
        {
          name: 'A blacklisted guarantor stops the lease',
          steps: [
            { do: 'create', object: 'Renter', as: 'shady', values: { 'Full name': 'Shady', Blacklisted: true } },
            { do: 'create', object: 'Renter', as: 'kip', values: { 'Full name': 'Kip', Guarantor: 'shady' } },
            { do: 'cannotCreate', object: 'Rental', as: 'no', values: { Unit: '8C', 'Monthly rent': 30000, Tenant: 'kip' } },
          ],
        },
        {
          name: 'Keys are not handed over before the lease starts',
          steps: [
            { do: 'create', object: 'Renter', as: 'njeri', values: { 'Full name': 'Njeri' } },
            {
              do: 'cannotCreate',
              object: 'Rental',
              as: 'early',
              values: {
                Unit: '9D',
                'Monthly rent': 30000,
                Tenant: 'njeri',
                'Lease start': '2027-03-01',
                'Keys handed at': '2027-02-20T10:00:00Z',
              },
            },
            {
              do: 'create',
              object: 'Rental',
              as: 'onTime',
              values: {
                Unit: '9D',
                'Monthly rent': 30000,
                Tenant: 'njeri',
                'Lease start': '2027-03-01',
                'Keys handed at': '2027-03-01T10:00:00Z',
              },
            },
          ],
        },
        {
          name: 'A unit is let once',
          steps: [
            { do: 'create', object: 'Renter', as: 'wanjiru', values: { 'Full name': 'Wanjiru' } },
            { do: 'create', object: 'Rental', as: 'first', values: { Unit: '7A', 'Monthly rent': 40000, Tenant: 'wanjiru' } },
            { do: 'cannotCreate', object: 'Rental', as: 'second', values: { Unit: '7A', 'Monthly rent': 42000, Tenant: 'wanjiru' } },
            { do: 'update', record: 'first', values: { 'Monthly rent': 41000 } },
          ],
        },
        {
          name: 'Rent must be above zero',
          steps: [
            { do: 'create', object: 'Renter', as: 'baraka', values: { 'Full name': 'Baraka' } },
            { do: 'cannotCreate', object: 'Rental', as: 'free', values: { Unit: '5C', 'Monthly rent': 0, Tenant: 'baraka' } },
          ],
        },
      ],
    };
    // The first answer has the wrong shape; the gateway sends the reasons back and asks again. Then come the scenarios,
    // and a correction that has nothing to add.
    const { summary, objects, scenarios } = blueprint;
    script.push({ summary: 'x' }, { summary, objects }, { scenarios }, {});
    const drafted = await run('composer.draft', {
      description: 'We rent out flats in Nairobi and track leases and tenants.',
      answers: [{ question: 'Do you take a deposit?', answer: 'Yes' }],
    });
    expect(drafted.status).toBe(200);
    expect((drafted.json['result'] as { blueprint: unknown }).blueprint).toEqual(blueprint);

    const preview = (await run('composer.preview', { blueprint })).json['result'] as {
      passed: boolean;
      problems: string[];
      changeSet: { ops: { entry: { id: string } }[] };
      results: { name: string; ok: boolean; origin: string }[];
      report: { ok: boolean };
      metadataVersion: number;
    };
    expect(preview.problems).toEqual([]);
    expect(preview.report.ok).toBe(true);
    expect(preview.results.filter((r) => !r.ok)).toEqual([]);
    expect(preview.results.map((r) => r.origin)).toEqual(expect.arrayContaining(['blueprint', 'generated']));
    // Rentals read their renter in a rule, so the generator writes no tests for them (it cannot
    // choose linked values); renters still get theirs.
    expect(preview.results.length).toBeGreaterThanOrEqual(5);
    expect(preview.passed).toBe(true);
    // Nothing was stored by the preview.
    expect((await run('metadata.resolved', {})).json['result']).toMatchObject({ version: preview.metadataVersion });

    // A scenario that expects the wrong thing stops the build.
    const wrong = {
      ...blueprint,
      scenarios: [
        {
          name: 'Wrong',
          steps: [
            { do: 'create', object: 'Renter', as: 'x', values: { 'Full name': 'X' } },
            { do: 'check', record: 'x', field: 'Full name', equals: 'Y' },
          ],
        },
      ],
    };
    const refused = await run('composer.apply', { blueprint: wrong, expectedVersion: preview.metadataVersion });
    expect(refused.json).toMatchObject({ code: 'SCENARIO_FAILED', details: { failed: ['Wrong'] } });
    // People without metadata rights cannot use the composer.
    const viewerish = await call('POST', '/v1/auth/sign-in', { email: 'viewer@api.test', password: PASS });
    expect((await run('composer.preview', { blueprint }, String(viewerish.json['token']))).json['code']).toBe('FORBIDDEN');

    const built = await run('composer.apply', { blueprint, expectedVersion: preview.metadataVersion });
    expect(built.json['result']).toMatchObject({
      version: preview.metadataVersion + 1,
      title: 'Add Rentals and Renters',
      scenarios: { failed: 0 },
    });
    const history = (await run('metadata.history', {})).json['result'] as { title: string; source: string }[];
    expect(history.at(-1)).toMatchObject({ title: 'Add Rentals and Renters', source: 'ai' });

    // The built system works through the ordinary commands.
    const renter = (await run('records.create', { object: 'custom.renter', values: { fullName: 'Amani Otieno' } })).json['result'] as {
      id: string;
    };
    const flat = (
      await run('records.create', {
        object: 'custom.rental',
        values: { unit: '4B', monthlyRent: { amount: '85000', currency: 'KES' }, tenant: renter.id },
      })
    ).json['result'] as { id: string; values: { status: string } };
    expect(flat.values.status).toBe('draft');
    // The blueprint's rules hold in the built system.
    const early = await run('records.transition', { object: 'custom.rental', id: flat.id, version: 1, event: 'sign' });
    expect(early.json).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringContaining('Take the deposit before signing') as string,
    });
    const free = await run('records.create', {
      object: 'custom.rental',
      values: { unit: '5C', monthlyRent: { amount: '0', currency: 'KES' }, tenant: renter.id },
    });
    expect(free.json).toMatchObject({ code: 'VALIDATION_FAILED', message: 'Rent must be more than zero' });
    // A rule reading the linked renter, loaded by the platform as the caller sees it.
    const zed = (await run('records.create', { object: 'custom.renter', values: { fullName: 'Zed', blacklisted: true } })).json[
      'result'
    ] as {
      id: string;
    };
    const refusedRenter = await run('records.create', {
      object: 'custom.rental',
      values: { unit: '6D', monthlyRent: { amount: '50000', currency: 'KES' }, tenant: zed.id },
    });
    expect(refusedRenter.json).toMatchObject({ code: 'VALIDATION_FAILED', message: 'This renter cannot rent' });
    // A rule counting other records, computed by the platform across the workspace.
    const twice = await run('records.create', {
      object: 'custom.rental',
      values: { unit: '4B', monthlyRent: { amount: '60000', currency: 'KES' }, tenant: renter.id },
    });
    expect(twice.json).toMatchObject({ code: 'VALIDATION_FAILED', message: 'This unit already has a lease' });
    // Two links deep: the renter's guarantor, loaded with the caller's access.
    const kip = (await run('records.create', { object: 'custom.renter', values: { fullName: 'Kip', guarantor: zed.id } })).json[
      'result'
    ] as { id: string };
    const guaranteed = await run('records.create', {
      object: 'custom.rental',
      values: { unit: '8C', monthlyRent: { amount: '30000', currency: 'KES' }, tenant: kip.id },
    });
    expect(guaranteed.json).toMatchObject({ code: 'VALIDATION_FAILED', message: "This renter's guarantor is blacklisted" });
    // A date-time against a date: compared by its day in the workspace's time zone.
    const keysEarly = await run('records.create', {
      object: 'custom.rental',
      values: {
        unit: '9D',
        monthlyRent: { amount: '30000', currency: 'KES' },
        tenant: renter.id,
        leaseStart: '2027-03-01',
        keysHandedAt: '2027-02-20T10:00:00Z',
      },
    });
    expect(keysEarly.json).toMatchObject({ code: 'VALIDATION_FAILED', message: 'Hand over the keys on or after the lease start' });
    await run('records.update', {
      object: 'custom.rental',
      id: flat.id,
      version: 1,
      values: { deposit: { amount: '85000', currency: 'KES' } },
    });
    const signed = await run('records.transition', { object: 'custom.rental', id: flat.id, version: 2, event: 'sign' });
    expect((signed.json['result'] as { values: { status: string } }).values.status).toBe('signed');
    const usage = (await run('ai.settings', {})).json['result'] as { usage: { calls: number } };
    expect(usage.usage.calls).toBe(5);
  });

  it('composer with modules: suggests modules that fit, then installs them and builds on them in one change', async () => {
    const run = (name: string, input: unknown) => call('POST', ws(`commands/${name}`), input, owner.token);
    const blueprint = {
      summary: 'Deliveries to contacts',
      objects: [
        { name: 'Contact', plural: 'Contacts', fields: [{ name: 'Name', type: 'text', required: true }] },
        {
          name: 'Delivery',
          plural: 'Deliveries',
          fields: [
            { name: 'Address', type: 'text', required: true },
            { name: 'Customer', type: 'relation', linksTo: 'Contact' },
          ],
        },
      ],
      scenarios: [],
    };
    const suggested = (await run('composer.suggestModules', { blueprint })).json['result'] as {
      modules: { key: string; covers: { name: string; object: string }[]; requires: string[] }[];
    };
    const accounting = suggested.modules.find((m) => m.key === 'accounting');
    expect(accounting?.covers).toEqual([expect.objectContaining({ name: 'Contact', object: 'accounting.contact' })]);
    // System modules are never suggested; they come with every workspace.
    expect(suggested.modules.every((m) => !m.key.startsWith('fixture-'))).toBe(true);

    const preview = (await run('composer.preview', { blueprint, modules: ['accounting'] })).json['result'] as {
      passed: boolean;
      problems: string[];
      decisions: Record<string, { action: string; object?: string }>;
      changeSet: { ops: { op: string; module?: string }[] };
      metadataVersion: number;
    };
    expect(preview.problems).toEqual([]);
    expect(preview.changeSet.ops[0]).toMatchObject({ op: 'installModule', module: 'accounting' });
    expect(preview.decisions['Contact']).toMatchObject({ action: 'reuse', object: 'accounting.contact' });
    expect(preview.passed).toBe(true);
    // Nothing is installed by a preview.
    const installed = async () =>
      ((await run('metadata.resolved', {})).json['result'] as { modules: { key: string }[] }).modules.map((m) => m.key);
    expect(await installed()).not.toContain('accounting');

    const unknown = await run('composer.preview', { blueprint, modules: ['no-such-module'] });
    expect(unknown.json['code']).toBe('NOT_FOUND');

    const built = await run('composer.apply', { blueprint, modules: ['accounting'], expectedVersion: preview.metadataVersion });
    expect(built.json['result']).toMatchObject({ version: preview.metadataVersion + 1 });
    expect(await installed()).toContain('accounting');
    // Deliveries link to the module's contacts.
    const fields = (await run('metadata.resolved', {})).json['result'] as { components: { id: string; props: Record<string, unknown> }[] };
    expect(fields.components.find((c) => c.id === 'field:custom.delivery.customer')?.props).toMatchObject({ target: 'accounting.contact' });
    // Once installed, the module is not suggested again.
    const again = (await run('composer.suggestModules', { blueprint })).json['result'] as { modules: { key: string }[] };
    expect(again.modules.map((m) => m.key)).not.toContain('accounting');
  });

  it('rate-limits repeated sign-in attempts', async () => {
    const strict = await createApp(platform, { AUTH_RATE_LIMIT: 5, WEB_URL: 'http://web.test' }, () => undefined);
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
