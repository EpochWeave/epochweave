/** Public pages over HTTP: open without a session, limited per sender and per page, and quiet about everything else. */
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { createApp } from '../src/http/create-app';

let t: TestDatabase;
let platform: Platform;
let app: NestFastifyApplication;
let page: string;
let made: () => Promise<number>;

async function call(method: 'GET' | 'POST', url: string, body?: unknown, from = '10.0.0.1', token?: string) {
  const res = await app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url,
      remoteAddress: from,
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
      headers: token !== undefined ? { authorization: `Bearer ${token}` } : {},
    });
  return { status: res.statusCode, headers: res.headers, text: res.body, json: JSON.parse(res.body) as Record<string, unknown> };
}

beforeAll(async () => {
  t = await createTestDatabase();
  platform = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    webUrl: 'http://web.test',
    registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-public-test-${randomBytes(6).toString('hex')}`,
    },
  });
  app = await createApp(
    platform,
    { AUTH_RATE_LIMIT: 100, WEB_URL: 'http://web.test', PUBLIC_SEND_RATE_LIMIT: 4, PUBLIC_PAGE_HOURLY_LIMIT: 9 },
    () => undefined,
  );
  const s = await call('POST', '/v1/auth/sign-up', {
    email: 'owner@public.test',
    password: 'a long and memorable passphrase',
    displayName: 'Owner',
    workspaceName: 'Camp',
  });
  const token = String(s.json['token']);
  const run = async (name: string, input: unknown): Promise<Record<string, unknown>> => {
    const r = await call('POST', `/v1/workspaces/${String(s.json['workspaceId'])}/commands/${name}`, input, '10.0.0.1', token);
    expect([name, r.status, r.text]).toEqual([name, 200, r.text]);
    return r.json['result'] as Record<string, unknown>;
  };
  const define = (id: string, type: string, props: Record<string, unknown>) => ({
    op: 'upsertEntry',
    entry: { op: 'define', id, type, props },
  });
  const ops = [
    define('object:custom.ask', 'object', { key: 'custom.ask', labelSingular: 'Question', labelPlural: 'Questions', titleField: 'name' }),
    define('field:custom.ask.name', 'field', { object: 'custom.ask', key: 'name', type: 'text', label: 'Name' }),
    define('screen:custom.ask', 'screen', { name: 'Ask us', elements: [], form: { object: 'custom.ask', fields: [{ field: 'name' }] } }),
  ];
  await run('metadata.apply', { expectedVersion: 0, changeSet: { title: 'Form', source: 'user', ops } });
  const { url } = await run('publicPages.publish', { screen: 'screen:custom.ask' });
  expect(url).toMatch(/^http:\/\/web\.test\/p\/ask-us-[a-z0-9]{12}$/);
  page = `/v1/public/${String(url).slice(String(url).lastIndexOf('/') + 1)}`;
  made = async () => Number((await run('records.count', { object: 'custom.ask' }))['total']);
}, 120_000);
afterAll(async () => {
  await app.close();
  await platform.close();
  await t.drop();
});

it('opens without a session and is kept by nobody', async () => {
  const r = await call('GET', page);
  expect(r.status).toBe(200);
  expect(r.headers['cache-control']).toBe('no-store');
  expect(r.headers['x-robots-tag']).toBe('noindex');
  expect(r.json).toMatchObject({ kind: 'form', name: 'Ask us', client: { name: 'Camp' } });
  const wrong = await call('GET', `${page.slice(0, -1)}!`);
  const unknown = await call('GET', `${page.slice(0, -1)}0`);
  expect([wrong.status, unknown.status]).toEqual([422, 404]);
});

it('keeps an answer, but not one from a program that fills in every box', async () => {
  expect((await call('POST', `${page}/form`, { id: randomUUID(), values: { name: 'Amina' } })).json).toEqual({ sent: true });
  const program = { id: randomUUID(), values: { name: 'Buy now' }, website: 'http://spam.test' };
  expect((await call('POST', `${page}/form`, program)).json).toEqual({ sent: true });
  expect(await made()).toBe(1);
  const long = await call('POST', `${page}/form`, { id: randomUUID(), values: { name: 'x'.repeat(20_000) } }, '10.0.0.2');
  expect(long.status).toBe(422);
});

it('stops one sender, and then the page, from being flooded', async () => {
  const send = async (from: string): Promise<number> =>
    (await call('POST', `${page}/form`, { id: randomUUID(), values: { name: 'Again' } }, from)).status;
  const one = [];
  for (let i = 0; i < 6; i++) one.push(await send('10.0.0.3'));
  expect(one).toEqual([200, 200, 200, 200, 429, 429]);
  const others = [];
  for (let i = 4; i < 9; i++) others.push(await send(`10.0.0.${String(i)}`));
  expect(others).toContain(429);
  expect(await made()).toBeLessThanOrEqual(9);
});
