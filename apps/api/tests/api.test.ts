/**
 * The API end to end, in-process: sign up, customize the workspace through a command, store and
 * read records through REST, GraphQL and MCP, and check permissions and errors.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createApp } from '../src/http/create-app';
import { createPlatform, type Platform } from '../src/platform';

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
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-api-test-${randomBytes(6).toString('hex')}`,
    },
  });
  app = await createApp(platform, { AUTH_RATE_LIMIT: 5 }, () => undefined);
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
      (await call('POST', ws('commands/metadata.apply'), { expectedVersion: 1, changeSet: { title: 'x', source: 'ui', ops: [] } }, vtoken))
        .json['code'],
    ).toBe('FORBIDDEN');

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

  it('rate-limits repeated sign-in attempts', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++)
      statuses.push((await call('POST', '/v1/auth/sign-in', { email: 'owner@api.test', password: 'wrong wrong wrong' })).status);
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[6]).toBe(429);
  });
});
