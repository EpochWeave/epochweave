/**
 * Rate limits through the API (ADR 0028): commands per person and per workspace on every transport,
 * shared by API instances through Postgres, with RateLimit headers and Retry-After.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { createApp } from '../src/http/create-app';

let t: TestDatabase;
let platform: Platform;
let one: NestFastifyApplication;
let two: NestFastifyApplication;
const logged: unknown[] = [];
const LIMITS = {
  AUTH_RATE_LIMIT: 3,
  WEB_URL: 'http://web.test',
  COMMAND_READ_RATE_LIMIT: 4,
  COMMAND_WRITE_RATE_LIMIT: 2,
  WORKSPACE_RATE_LIMIT: 7,
} as const;

async function call(app: NestFastifyApplication, url: string, body: unknown, token?: string) {
  const res = await app
    .getHttpAdapter()
    .getInstance()
    .inject({ method: 'POST', url, payload: body as Record<string, unknown>, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.statusCode, headers: res.headers, json: res.body === '' ? {} : (JSON.parse(res.body) as Record<string, unknown>) };
}

beforeAll(async () => {
  t = await createTestDatabase();
  platform = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-limits-test-${randomBytes(6).toString('hex')}`,
    },
  });
  // Two API instances over one database: counts are shared.
  one = await createApp(platform, LIMITS, (e) => logged.push(e));
  two = await createApp(platform, LIMITS, () => undefined);
});
afterAll(async () => {
  await one.close();
  await two.close();
  await platform.close();
  await t.drop();
});

async function owner(email: string): Promise<{ token: string; ws: string }> {
  const r = await call(one, '/v1/auth/sign-up', {
    email,
    password: 'a long and memorable passphrase',
    displayName: 'Wairimu',
    workspaceName: email,
  });
  const me = await one
    .getHttpAdapter()
    .getInstance()
    .inject({ method: 'GET', url: '/v1/auth/me', headers: { authorization: `Bearer ${String(r.json['token'])}` } });
  const ws = (JSON.parse(me.body) as { workspaces: { tenantId: string }[] }).workspaces[0]?.tenantId ?? '';
  return { token: String(r.json['token']), ws };
}

describe('rate limits over the API', () => {
  it('limits reads per person across both instances, with headers and Retry-After', async () => {
    const { token, ws } = await owner('reads@limits.test');
    const url = `/v1/workspaces/${ws}/commands/workspace.settings`;
    const first = await call(one, url, {}, token);
    expect(first.status).toBe(200);
    expect(first.headers['ratelimit-limit']).toBe('4');
    expect(first.headers['ratelimit-remaining']).toBe('3');
    expect((await call(two, url, {}, token)).status).toBe(200);
    expect((await call(one, url, {}, token)).status).toBe(200);
    expect((await call(two, url, {}, token)).status).toBe(200);
    const refused = await call(one, url, {}, token);
    expect(refused.status).toBe(429);
    expect(refused.json).toMatchObject({ code: 'RATE_LIMITED', details: { limit: 4 } });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('limits writes separately and more tightly, and GraphQL and MCP count too', async () => {
    const { token, ws } = await owner('writes@limits.test');
    const write = `/v1/workspaces/${ws}/commands/workspace.update`;
    expect((await call(one, write, { name: 'A' }, token)).status).toBe(200);
    expect((await call(two, write, { name: 'B' }, token)).status).toBe(200);
    expect((await call(one, write, { name: 'C' }, token)).status).toBe(429);
    // Reads still go through.
    expect((await call(one, `/v1/workspaces/${ws}/commands/workspace.settings`, {}, token)).status).toBe(200);
    const mcp = await call(
      two,
      `/v1/workspaces/${ws}/mcp`,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'workspace_update', arguments: { name: 'D' } } },
      token,
    );
    expect(mcp.json).toMatchObject({ result: { isError: true } });
    expect(JSON.stringify(mcp.json)).toContain('RATE_LIMITED');
    const gql = await call(
      one,
      `/v1/workspaces/${ws}/graphql`,
      { query: 'mutation($i: JSON!) { executeCommand(name: "workspace.update", input: $i) }', variables: { i: { name: 'E' } } },
      token,
    );
    expect(JSON.stringify(gql.json)).toContain('RATE_LIMITED');
  });

  it('limits the workspace as a whole, so an agent cannot use what is left of everyone', async () => {
    const { token, ws } = await owner('team@limits.test');
    const url = (c: string) => `/v1/workspaces/${ws}/commands/${c}`;
    const created = await call(one, url('agents.create'), { name: 'Loop', role: 'viewer' }, token);
    expect(created.status).toBe(200);
    const agent = (created.json['result'] as { token: string }).token;
    // The person: 4 reads and 1 more write, 6 commands in the workspace with the agent's creation.
    for (let i = 0; i < 4; i++) expect((await call(two, url('workspace.settings'), {}, token)).status).toBe(200);
    expect((await call(one, url('workspace.update'), { name: 'Team' }, token)).status).toBe(200);
    // The agent has its own allowance, but only one command is left for the workspace.
    expect((await call(one, url('workspace.settings'), {}, agent)).status).toBe(200);
    const refused = await call(two, url('workspace.settings'), {}, agent);
    expect(refused.status).toBe(429);
    expect(refused.json['message']).toBe('This workspace is making too many requests; wait a moment and try again');
  });

  it('limits sign-in attempts across both instances', async () => {
    const tries = [];
    for (let i = 0; i < 4; i++)
      tries.push(
        (await call(i % 2 ? one : two, '/v1/auth/sign-in', { email: 'nobody@limits.test', password: 'wrong wrong wrong' })).status,
      );
    expect(tries).toEqual([401, 401, 401, 429]);
  });
});

describe('a request that cannot be read', () => {
  it("is the caller's to put right, and is not logged as a fault of ours", async () => {
    const send = async (payload: string) => {
      const res = await one
        .getHttpAdapter()
        .getInstance()
        .inject({ method: 'POST', url: '/v1/auth/sign-in', payload, headers: { 'content-type': 'application/json' } });
      return { status: res.statusCode, code: (JSON.parse(res.body) as { code: string }).code };
    };
    const before = logged.length;
    expect(await send('{"email":')).toEqual({ status: 400, code: 'BAD_REQUEST' });
    expect(await send(`"${'x'.repeat(3_000_000)}"`)).toEqual({ status: 413, code: 'BAD_REQUEST' });
    expect(logged).toHaveLength(before);
  });
});
