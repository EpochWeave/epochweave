/**
 * The API end to end, in-process: sign up, customize the workspace through a command, store and
 * read records through REST, GraphQL and MCP, and check permissions and errors.
 */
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
  platform = await createPlatform({ ownerUrl: owner_.connectionString, appUrl: app_.connectionString, registryDir });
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

  it('a viewer can read but not write; a stranger cannot even read', async () => {
    const inv = await platform.identity.invite(
      owner.workspaceId,
      (await platform.identity.authenticate(owner.token)).user.id,
      'viewer@api.test',
      'viewer',
    );
    const viewer = await call('POST', '/v1/auth/sign-up', {
      email: 'viewer@api.test',
      password: PASS,
      displayName: 'V',
      workspaceName: 'V',
    });
    const vtoken = String(viewer.json['token']);
    await platform.identity.acceptInvitation(inv.token, (await platform.identity.authenticate(vtoken)).user);
    expect((await call('POST', ws('commands/records.list'), { object: 'custom.task' }, vtoken)).status).toBe(200);
    expect(
      (await call('POST', ws('commands/records.create'), { object: 'custom.task', values: { title: 'x' } }, vtoken)).json['code'],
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
  });

  it('rate-limits repeated sign-in attempts', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++)
      statuses.push((await call('POST', '/v1/auth/sign-in', { email: 'owner@api.test', password: 'wrong wrong wrong' })).status);
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[6]).toBe(429);
  });
});
