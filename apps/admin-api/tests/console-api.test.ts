/**
 * The operator console's API over HTTP (ADR 0031): invite, enrol and sign in with cookies; the
 * header and origin every change needs; the address allowlist; roles; fresh codes; the log.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { base32Decode, hotp, totpStep } from '@ew/platform/identity';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { createApp } from '../src/http/create-app';

const WEB = 'http://console.test';
const PASS = 'a long staff passphrase';
const clock = new FixedClock(new Date('2026-12-25T08:00:00Z'));
let t: TestDatabase;
let platform: Platform;
let app: NestFastifyApplication;
let locked: NestFastifyApplication;

interface Res {
  status: number;
  json: Record<string, unknown>;
  cookie?: string;
  headers: Record<string, unknown>;
}
async function call(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  opts: { body?: unknown; cookie?: string; staffHeader?: boolean; origin?: string; on?: NestFastifyApplication; ip?: string } = {},
): Promise<Res> {
  const res = await (opts.on ?? app)
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url,
      ...(opts.ip ? { remoteAddress: opts.ip } : {}),
      ...(opts.body !== undefined ? { payload: opts.body as Record<string, unknown> } : {}),
      headers: {
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
        ...(opts.staffHeader === false || method === 'GET' ? {} : { 'x-ew-staff': '1' }),
        ...(opts.origin ? { origin: opts.origin } : {}),
      },
    });
  const set = res.headers['set-cookie'];
  const cookie = typeof set === 'string' ? set : Array.isArray(set) ? set[0] : undefined;
  let json: Record<string, unknown>;
  try {
    json = res.body === '' ? {} : (JSON.parse(res.body) as Record<string, unknown>);
  } catch {
    json = { text: res.body };
  }
  return { status: res.statusCode, json, ...(cookie ? { cookie } : {}), headers: res.headers };
}
const secrets = new Map<string, string>();
const codeFor = (email: string): string => {
  clock.advance(30_000);
  return hotp(base32Decode(secrets.get(email) ?? ''), totpStep(clock.now()));
};
async function enrol(link: string): Promise<string> {
  const token = link.slice(link.indexOf('#') + 1);
  const d = await call('POST', '/v1/invites/details', { body: { token } });
  secrets.set(String(d.json['email']), String(d.json['secret']));
  const r = await call('POST', '/v1/invites/accept', { body: { token, password: PASS, code: codeFor(String(d.json['email'])) } });
  expect(r.status).toBe(200);
  return (r.cookie ?? '').split(';')[0] ?? '';
}

beforeAll(async () => {
  t = await createTestDatabase();
  const owner = t.db.owner.options as { connectionString: string };
  const appDb = t.db.app.options as { connectionString: string };
  platform = await createPlatform({
    ownerUrl: owner.connectionString,
    appUrl: appDb.connectionString,
    registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
    clock,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-console-api-${randomBytes(6).toString('hex')}`,
    },
  });
  app = await createApp(platform, { ADMIN_WEB_URL: WEB, COOKIE_SECURE: 'true', SIGN_IN_RATE_LIMIT: 100 }, () => undefined);
  locked = await createApp(
    platform,
    { ADMIN_WEB_URL: WEB, COOKIE_SECURE: 'true', SIGN_IN_RATE_LIMIT: 100, ADMIN_ALLOWED_IPS: '10.1.0.0/16' },
    () => undefined,
  );
}, 120_000);
afterAll(async () => {
  await app.close();
  await locked.close();
  await platform.close();
  await t.drop();
});

describe('the console API', () => {
  let owner = '';

  it('the first owner enrols from the link and gets a strict, http-only cookie', async () => {
    const first = await platform.staff.createFirstOwner({ email: 'owner@epochweave.test', name: 'Owner' });
    const token = first.inviteToken;
    const d = await call('POST', '/v1/invites/details', { body: { token } });
    secrets.set('owner@epochweave.test', String(d.json['secret']));
    expect(d.json).toMatchObject({ email: 'owner@epochweave.test' });
    const r = await call('POST', '/v1/invites/accept', { body: { token, password: PASS, code: codeFor('owner@epochweave.test') } });
    expect(r.cookie).toMatch(/^ew_staff=ews_/);
    expect(r.cookie).toMatch(/HttpOnly/);
    expect(r.cookie).toMatch(/SameSite=Strict/);
    expect(r.cookie).toMatch(/Secure/);
    expect(r.cookie).toMatch(/Path=\/v1/);
    owner = (r.cookie ?? '').split(';')[0] ?? '';
    const me = await call('GET', '/v1/me', { cookie: owner });
    expect(me.json).toMatchObject({ staff: { email: 'owner@epochweave.test', roles: ['owner'] } });
    expect(me.json['capabilities']).toContain('staff.manage');
    expect(me.headers['cache-control']).toBe('no-store');
    expect(me.headers['x-frame-options']).toBe('DENY');
  });

  it('refuses changes without the console header or from another origin, and calls without a session', async () => {
    expect((await call('POST', '/v1/auth/sign-in', { body: { email: 'a@b.test', password: 'x' }, staffHeader: false })).status).toBe(403);
    expect(
      (
        await call('POST', '/v1/clients/00000000-0000-7000-8000-000000000001/notes', {
          body: { body: 'x' },
          cookie: owner,
          origin: 'https://evil.test',
        })
      ).status,
    ).toBe(403);
    expect((await call('GET', '/v1/clients')).status).toBe(401);
    // A customer's bearer token is not a session here.
    expect((await call('GET', '/v1/clients', { cookie: 'ew_staff=customer-token' })).status).toBe(401);
  });

  it('the allowlist keeps other addresses out, even before sign-in', async () => {
    expect((await call('GET', '/health', { on: locked, ip: '203.0.113.9' })).status).toBe(403);
    expect((await call('GET', '/health', { on: locked, ip: '10.1.2.3' })).status).toBe(200);
  });

  it('owners invite staff with a fresh code; the link goes in the fragment', async () => {
    expect(
      (
        await call('POST', '/v1/staff', {
          cookie: owner,
          body: { email: 'rev@epochweave.test', name: 'Rev', roles: ['reviewer'], reason: 'Module reviewer', code: '000000' },
        })
      ).status,
    ).toBe(422);
    const r = await call('POST', '/v1/staff', {
      cookie: owner,
      body: {
        email: 'rev@epochweave.test',
        name: 'Rev',
        roles: ['reviewer'],
        reason: 'Module reviewer',
        code: codeFor('owner@epochweave.test'),
      },
    });
    expect(r.status).toBe(201);
    expect(String(r.json['inviteLink'])).toMatch(/^http:\/\/console\.test\/invite#/);
    const rev = await enrol(String(r.json['inviteLink']));
    expect((await call('GET', '/v1/staff', { cookie: rev })).status).toBe(403);
    expect((await call('GET', '/v1/clients', { cookie: rev })).status).toBe(403);
    expect((await call('GET', '/v1/modules/review', { cookie: rev })).json).toEqual({ versions: [] });
  });

  it('signs in in two steps; signing out ends the session', async () => {
    const one = await call('POST', '/v1/auth/sign-in', { body: { email: 'rev@epochweave.test', password: PASS } });
    expect(one.status).toBe(200);
    const two = await call('POST', '/v1/auth/verify', { body: { challenge: one.json['challenge'], code: codeFor('rev@epochweave.test') } });
    const cookie = (two.cookie ?? '').split(';')[0] ?? '';
    expect((await call('GET', '/v1/me', { cookie })).status).toBe(200);
    const out = await call('POST', '/v1/auth/sign-out', { cookie });
    expect(out.cookie).toMatch(/Max-Age=0/);
    expect((await call('GET', '/v1/me', { cookie })).status).toBe(401);
  });

  it('clients, a suspension with a code, and the log with its export and check', async () => {
    const shop = await platform.identity.signUp({
      email: 'boss@shop.test',
      password: 'a long shop passphrase',
      displayName: 'Boss',
      workspaceName: 'Shop',
    });
    const list = await call('GET', '/v1/clients?search=shop', { cookie: owner });
    expect((list.json['clients'] as { id: string }[]).map((c) => c.id)).toEqual([shop.tenantId]);
    const s = await call('POST', `/v1/clients/${shop.tenantId}/suspend`, {
      cookie: owner,
      body: { reason: 'Testing the console', code: codeFor('owner@epochweave.test') },
    });
    expect(s.json).toMatchObject({ client: { suspended: { reason: 'Testing the console' } } });
    await call('POST', `/v1/clients/${shop.tenantId}/restore`, { cookie: owner, body: { reason: 'Done testing' } });
    const log = await call('GET', `/v1/log?workspace=${shop.tenantId}`, { cookie: owner });
    expect((log.json['entries'] as { action: string }[]).map((e) => e.action)).toEqual(['client.restore', 'client.suspend']);
    expect((log.json['entries'] as { targetName: string }[])[0]?.targetName).toBe('Shop');
    const csv = await call('GET', '/v1/log/export', { cookie: owner });
    expect(String(csv.json['text'])).toMatch(/^seq,at,staff,action/);
    expect((await call('GET', '/v1/log/verify', { cookie: owner })).json).toMatchObject({ ok: true });
  });

  it('accounts, switches, announcements and health over the console API (ADR 0034)', async () => {
    const found = await call('GET', '/v1/accounts?search=boss@shop', { cookie: owner });
    const id = (found.json['accounts'] as { id: string; email: string }[])[0]?.id ?? '';
    expect((found.json['accounts'] as { email: string }[]).map((a) => a.email)).toEqual(['boss@shop.test']);
    const ended = await call('POST', `/v1/accounts/${id}/end-sessions`, {
      cookie: owner,
      body: { reason: 'Customer asked to sign out everywhere' },
    });
    expect(ended.json).toMatchObject({ activeSessions: 0 });
    const off = await call('POST', '/v1/platform/switches/publishing', {
      cookie: owner,
      body: { enabled: false, reason: 'Registry maintenance', code: codeFor('owner@epochweave.test') },
    });
    expect((off.json['switches'] as { key: string; enabled: boolean }[]).find((x) => x.key === 'publishing')?.enabled).toBe(false);
    await call('POST', '/v1/platform/switches/publishing', { cookie: owner, body: { enabled: true, reason: 'Maintenance done' } });
    const made = await call('POST', '/v1/platform/announcements', {
      cookie: owner,
      body: { title: 'New reports', body: 'Charts now export to Excel.', tone: 'info', reason: 'Release notes' },
    });
    expect((made.json['announcements'] as { state: string }[])[0]?.state).toBe('showing');
    const health = await call('GET', '/v1/platform/health', { cookie: owner });
    expect(health.json).toMatchObject({ database: { ok: true } });
  });
  it('connectors: check, draft, test, the publish gate, the queue and OAuth apps (ADR 0039)', async () => {
    const def = {
      schema: 1,
      key: 'pay-local',
      version: '1.0.0',
      name: 'Pay Local',
      summary: 'Payments by phone',
      category: 'payments',
      baseUrl: 'https://127.0.0.1:9',
      auth: { type: 'none' },
      actions: [{ key: 'balance', name: 'Balance', kind: 'read', request: { method: 'GET', path: '/balance' } }],
      test: { request: { method: 'GET', path: '/balance' } },
    };
    const checked = await call('POST', '/v1/connectors/check', { cookie: owner, body: { definition: { ...def, key: 'Bad Key' } } });
    expect((checked.json['issues'] as { path: string }[]).map((i) => i.path)).toContain('key');
    const saved = await call('POST', '/v1/connectors/drafts', {
      cookie: owner,
      body: { definition: def, reason: 'M-Pesa style payments' },
    });
    expect(saved.json).toMatchObject({ key: 'pay-local', version: '1.0.0', status: 'draft' });
    // The network guard keeps trials off private addresses; the failed test is recorded.
    const tried = await call('POST', '/v1/connectors/pay-local/1.0.0/test', {
      cookie: owner,
      body: { settings: {}, run: { kind: 'test' } },
    });
    expect(tried.json).toMatchObject({ ok: false });
    const refused = await call('POST', '/v1/connectors/pay-local/1.0.0/publish', { cookie: owner, body: { reason: 'Ship it now' } });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.json)).toMatch(/see it pass/);
    const pulled = await call('POST', '/v1/connectors/pay-local/1.0.0/pull', { cookie: owner, body: { reason: 'Not ready yet' } });
    expect(pulled.status).toBe(422);
    const app = await call('PUT', '/v1/connectors/pay-local/oauth-app', {
      cookie: owner,
      body: { clientId: 'client-1', clientSecret: 'shh-secret', reason: 'Our app at the service' },
    });
    expect(app.status).toBe(204);
    const one = await call('GET', '/v1/connectors/pay-local', { cookie: owner });
    expect(one.json).toMatchObject({ listing: { key: 'pay-local', oauthApp: { clientId: 'client-1' } }, versions: [{ status: 'draft' }] });
    expect(JSON.stringify(one.json)).not.toContain('shh-secret');
    expect((await call('GET', '/v1/connectors/review?status=draft', { cookie: owner })).json['versions']).toHaveLength(1);
    expect((await call('GET', '/v1/connectors/review?status=nope', { cookie: owner })).status).toBe(422);
    const gone = await call('DELETE', '/v1/connectors/pay-local/1.0.0', { cookie: owner, body: { reason: 'Starting over' } });
    expect(gone.status).toBe(204);
  });
});
