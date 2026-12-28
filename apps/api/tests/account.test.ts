/**
 * A person's own account security through the API (ADR 0027): password reset by email, two-step
 * sign-in, sessions, profile and single sign-on with an in-memory provider.
 */
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { SecretBox } from '@ew/platform/secrets';
import { base32Decode, hotp, totpStep, logMailer } from '@ew/platform/identity';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { createApp } from '../src/http/create-app';

const ISSUER = 'https://id.example.test';
const PASS = 'a long and memorable passphrase';
let t: TestDatabase;
let platform: Platform;
let app: NestFastifyApplication;
const mail = logMailer(() => undefined);
const grants = new Map<string, { challenge: string; claims: Record<string, unknown> }>();
let signingKey: CryptoKey;
let jwk: JWK;

async function call(method: 'GET' | 'POST', url: string, body?: unknown, token?: string) {
  const res = await app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'user-agent': 'AccountTest/1.0' },
    });
  return { status: res.statusCode, json: res.body === '' ? {} : (JSON.parse(res.body) as Record<string, unknown>) };
}

/** The provider's side: discovery, keys, and a token endpoint that checks PKCE. */
async function providerFetch(url: string, init?: { method?: string; body?: string }) {
  const json = (v: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: () => Promise.resolve(v) });
  if (url === `${ISSUER}/.well-known/openid-configuration`)
    return json({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/authorize`,
      token_endpoint: `${ISSUER}/token`,
      jwks_uri: `${ISSUER}/jwks`,
    });
  if (url === `${ISSUER}/jwks`) return json({ keys: [jwk] });
  if (url === `${ISSUER}/token`) {
    const body = new URLSearchParams(init?.body);
    const g = grants.get(body.get('code') ?? '');
    if (
      !g ||
      createHash('sha256')
        .update(body.get('code_verifier') ?? '')
        .digest('base64url') !== g.challenge
    )
      return json({}, false);
    const now = Math.floor(Date.now() / 1000);
    const idToken = await new SignJWT(g.claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience('ew-client')
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(signingKey);
    return json({ id_token: idToken });
  }
  return json({}, false);
}

beforeAll(async () => {
  const keys = await generateKeyPair('RS256');
  signingKey = keys.privateKey;
  jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256' };
  t = await createTestDatabase();
  const owner = t.db.owner.options as { connectionString: string };
  const appDb = t.db.app.options as { connectionString: string };
  platform = await createPlatform({
    ownerUrl: owner.connectionString,
    appUrl: appDb.connectionString,
    registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    mailer: mail,
    oidc: {
      providers: [{ id: 'acme', name: 'Acme ID', issuer: ISSUER, clientId: 'ew-client' }],
      redirectBase: 'http://web.test/sign-in/sso',
      fetch: providerFetch,
    },
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-account-test-${randomBytes(6).toString('hex')}`,
    },
  });
  app = await createApp(platform, { AUTH_RATE_LIMIT: 100, WEB_URL: 'http://web.test' }, () => undefined);
});
afterAll(async () => {
  await app.close();
  await platform.close();
  await t.drop();
});

async function signUp(email: string): Promise<string> {
  const r = await call('POST', '/v1/auth/sign-up', { email, password: PASS, displayName: 'Achieng', workspaceName: 'Shop' });
  expect(r.status).toBe(201);
  return String(r.json['token']);
}

describe('account security over the API', () => {
  it('resets a forgotten password from the emailed link, with the same answer for unknown emails', async () => {
    const token = await signUp('reset@api.test');
    expect(await call('POST', '/v1/auth/password-reset/request', { email: 'nobody@api.test' })).toEqual({
      status: 202,
      json: { sent: true },
    });
    expect(mail.sent).toHaveLength(0);
    expect(await call('POST', '/v1/auth/password-reset/request', { email: 'Reset@api.test' })).toEqual({
      status: 202,
      json: { sent: true },
    });
    const m = mail.sent.at(-1);
    expect(m?.to).toBe('reset@api.test');
    const link = /http:\/\/web\.test\/reset-password#token=(\S+)/.exec(m?.text ?? '');
    expect(link).not.toBeNull();
    const resetToken = decodeURIComponent(link?.[1] ?? '');
    expect((await call('POST', '/v1/auth/password-reset/complete', { token: resetToken, password: 'a brand new passphrase' })).status).toBe(
      204,
    );
    expect((await call('GET', '/v1/auth/me', undefined, token)).status).toBe(401);
    expect((await call('POST', '/v1/auth/password-reset/complete', { token: resetToken, password: 'another new passphrase' })).status).toBe(
      422,
    );
    expect((await call('POST', '/v1/auth/sign-in', { email: 'reset@api.test', password: 'a brand new passphrase' })).status).toBe(200);
  });

  it('two-factor: set up, then the password only opens a challenge that a code answers', async () => {
    const token = await signUp('mfa@api.test');
    const setup = await call('POST', '/v1/auth/mfa/setup', undefined, token);
    expect(setup.status).toBe(200);
    const secret = String(setup.json['secret']);
    expect(String(setup.json['uri'])).toMatch(/^otpauth:\/\/totp\//);
    const now = () => hotp(base32Decode(secret), totpStep(new Date()));
    const on = await call('POST', '/v1/auth/mfa/enable', { code: now() }, token);
    expect(on.status).toBe(200);
    const recovery = on.json['recoveryCodes'] as string[];
    expect(recovery).toHaveLength(10);
    expect((await call('GET', '/v1/auth/account', undefined, token)).json).toMatchObject({ mfa: true, hasPassword: true });

    const first = await call('POST', '/v1/auth/sign-in', { email: 'mfa@api.test', password: PASS });
    expect(first.json).toEqual({ mfaRequired: true, challenge: expect.any(String) as string });
    expect((await call('POST', '/v1/auth/sign-in/mfa', { challenge: first.json['challenge'], code: '000000' })).status).toBe(422);
    const done = await call('POST', '/v1/auth/sign-in/mfa', { challenge: first.json['challenge'], code: recovery[0] });
    expect(done.status).toBe(200);
    expect((await call('GET', '/v1/auth/me', undefined, String(done.json['token']))).status).toBe(200);
  });

  it('profile and sessions: rename, list with the current one marked, end others, change password', async () => {
    const token = await signUp('me@api.test');
    const other = await call('POST', '/v1/auth/sign-in', { email: 'me@api.test', password: PASS });
    expect((await call('POST', '/v1/auth/account', { displayName: 'Achieng Odhiambo' }, token)).json).toMatchObject({
      user: { displayName: 'Achieng Odhiambo' },
    });
    const list = (await call('GET', '/v1/auth/sessions', undefined, token)).json['sessions'] as {
      id: string;
      current: boolean;
      userAgent?: string;
    }[];
    expect(list).toHaveLength(2);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    expect(list.every((s) => s.userAgent === 'AccountTest/1.0')).toBe(true);
    expect((await call('POST', '/v1/auth/sessions/end-others', undefined, token)).status).toBe(204);
    expect((await call('GET', '/v1/auth/me', undefined, String(other.json['token']))).status).toBe(401);
    expect(
      (await call('POST', '/v1/auth/account/password', { current: 'wrong passphrase', password: 'a new passphrase here' }, token)).status,
    ).toBe(422);
    expect((await call('POST', '/v1/auth/account/password', { current: PASS, password: 'a new passphrase here' }, token)).status).toBe(204);
    expect((await call('GET', '/v1/auth/me', undefined, token)).status).toBe(200);
    expect((await call('GET', '/v1/auth/account', undefined, 'ewa_not_a_session_token_at_all_123')).status).toBe(401);
  });

  it('single sign-on: start, come back with a code, get an account, then make a workspace', async () => {
    expect((await call('GET', '/v1/auth/oidc/providers')).json).toEqual({ providers: [{ id: 'acme', name: 'Acme ID' }] });
    const start = await call('POST', '/v1/auth/oidc/acme/start', { returnTo: '/settings' });
    const url = new URL(String(start.json['url']));
    expect(url.searchParams.get('redirect_uri')).toBe('http://web.test/sign-in/sso/acme');
    grants.set('the-code', {
      challenge: url.searchParams.get('code_challenge') ?? '',
      claims: { sub: 'acme-42', email: 'kamau@acme.test', email_verified: true, name: 'Kamau', nonce: url.searchParams.get('nonce') },
    });
    const back = await call('POST', '/v1/auth/oidc/acme/callback', { code: 'the-code', state: url.searchParams.get('state') });
    expect(back.status).toBe(200);
    expect(back.json).toMatchObject({ created: true, returnTo: '/settings', user: { email: 'kamau@acme.test', displayName: 'Kamau' } });
    const token = String(back.json['token']);
    expect((await call('GET', '/v1/auth/me', undefined, token)).json).toMatchObject({ workspaces: [] });
    const ws = await call('POST', '/v1/auth/workspaces', { name: 'Kamau Hardware' }, token);
    expect(ws.status).toBe(201);
    expect(ws.json).toMatchObject({ workspaceName: 'Kamau Hardware', role: 'owner' });
    const id = String(ws.json['tenantId']);
    expect((await call('POST', `/v1/workspaces/${id}/commands/workspace.settings`, {}, token)).status).toBe(200);
    // The state works once.
    expect((await call('POST', '/v1/auth/oidc/acme/callback', { code: 'the-code', state: url.searchParams.get('state') })).status).toBe(
      401,
    );
  });
});

describe('web sessions and response headers (ADR 0032)', () => {
  const inject = (o: { method: 'GET' | 'POST'; url: string; payload?: Record<string, unknown>; headers?: Record<string, string> }) =>
    app.getHttpAdapter().getInstance().inject(o);

  it('puts the web app session in an HTTP-only cookie and keeps the token out of the body', async () => {
    await signUp('cookie@api.test');
    const signIn = await inject({
      method: 'POST',
      url: '/v1/auth/sign-in',
      payload: { email: 'cookie@api.test', password: PASS },
      headers: { 'x-ew-session': 'cookie' },
    });
    expect(signIn.statusCode).toBe(200);
    const body = JSON.parse(signIn.body) as Record<string, unknown>;
    expect(body['token']).toBeUndefined();
    expect(body['expiresAt']).toBeTruthy();
    const setCookie = String(signIn.headers['set-cookie']);
    expect(setCookie).toMatch(/^ew_session=[^;]+; Path=\/v1; HttpOnly; SameSite=Strict; Expires=.+; Secure$/);
    const cookie = setCookie.split(';')[0] ?? '';

    const me = await inject({ method: 'GET', url: '/v1/auth/me', headers: { cookie, 'x-ew-session': 'cookie' } });
    expect(me.statusCode).toBe(200);
    // Without the opt-in header (a plain cross-site navigation or form), the cookie is not a session.
    expect((await inject({ method: 'GET', url: '/v1/auth/me', headers: { cookie } })).statusCode).toBe(401);
    const foreign = await inject({
      method: 'POST',
      url: '/v1/auth/account',
      payload: { displayName: 'Mallory' },
      headers: { cookie, 'x-ew-session': 'cookie', origin: 'https://evil.example' },
    });
    expect(foreign.statusCode).toBe(403);

    const out = await inject({
      method: 'POST',
      url: '/v1/auth/sign-out',
      headers: { cookie, 'x-ew-session': 'cookie', origin: 'http://web.test' },
    });
    expect(out.statusCode).toBe(204);
    expect(String(out.headers['set-cookie'])).toContain('Max-Age=0');
    expect((await inject({ method: 'GET', url: '/v1/auth/me', headers: { cookie, 'x-ew-session': 'cookie' } })).statusCode).toBe(401);
  });

  it('answers with security headers and a request id, keeping a well-formed one from the proxy', async () => {
    const res = await inject({ method: 'GET', url: '/health/live', headers: { 'x-request-id': 'edge-req-0001' } });
    expect(res.headers['x-request-id']).toBe('edge-req-0001');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['strict-transport-security']).toContain('max-age=');
    const odd = await inject({ method: 'GET', url: '/health/live', headers: { 'x-request-id': 'no spaces allowed' } });
    expect(odd.headers['x-request-id']).not.toBe('no spaces allowed');
  });

  it('counts requests by route template and serves metrics only with their secret', async () => {
    expect((await inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(404);
    const seen: { route: string; status: number }[] = [];
    const metered = await createApp(
      platform,
      { AUTH_RATE_LIMIT: 100, WEB_URL: 'http://web.test', METRICS_TOKEN: 'metrics-secret-0123456789abcdef' },
      () => undefined,
      { access: (e) => seen.push(e) },
    );
    try {
      const f = metered.getHttpAdapter().getInstance();
      await f.inject({ method: 'POST', url: '/v1/workspaces/0190f5a2-0000-7000-8000-0000000000a1/commands/records.list', payload: {} });
      expect((await f.inject({ method: 'GET', url: '/metrics', headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(401);
      const res = await f.inject({ method: 'GET', url: '/metrics', headers: { authorization: 'Bearer metrics-secret-0123456789abcdef' } });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('ew_http_requests_total{method="POST",route="/v1/workspaces/:workspaceId/commands/:name",status="401"} 1');
      expect(res.body).toContain('ew_db_connections{pool="app"}');
      expect(res.body).not.toContain('0190f5a2');
      expect(seen[0]).toMatchObject({ route: '/v1/workspaces/:workspaceId/commands/:name' });
    } finally {
      await metered.close();
    }
  });
});

describe('platform switches, announcements and exports over the API (ADR 0034)', () => {
  it('closes sign-up while staff have it off, and serves notices to signed-in people', async () => {
    await platform.staff.tx((q) => platform.switches.set(q, 'signups', false, null, new Date()));
    const closed = await call('POST', '/v1/auth/sign-up', {
      email: 'late@api.test',
      password: PASS,
      displayName: 'Late',
      workspaceName: 'Late',
    });
    expect(closed).toMatchObject({ status: 403, json: { code: 'FEATURE_OFF' } });
    await platform.staff.tx((q) => platform.switches.set(q, 'signups', true, null, new Date()));
    const token = await signUp('notices@api.test');
    expect(await call('GET', '/v1/announcements', undefined, token)).toEqual({ status: 200, json: { announcements: [] } });
    expect((await call('GET', '/v1/announcements')).status).toBe(401);
  });

  it('exports the workspace as a JSON file to its owner only', async () => {
    const token = await signUp('export@api.test');
    const me = (await call('GET', '/v1/auth/me', undefined, token)).json as { workspaces: { tenantId: string }[] };
    const ws = me.workspaces[0]?.tenantId ?? '';
    const res = await app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: 'GET', url: `/v1/workspaces/${ws}/export`, headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="epochweave-export-\d{4}-\d{2}-\d{2}\.json"$/);
    const doc = JSON.parse(res.body) as { format: string; workspace: { id: string }; records: Record<string, unknown> };
    expect(doc).toMatchObject({ format: 'epochweave.export/1', workspace: { id: ws }, records: {} });
    const other = await signUp('stranger@api.test');
    const refused = await app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: 'GET', url: `/v1/workspaces/${ws}/export`, headers: { authorization: `Bearer ${other}` } });
    expect(refused.statusCode).toBe(403);
  });
});

describe('delivering a system to a client with sign-up off (ADR 0043)', () => {
  it('lets the owner make a client workspace and an invited client join without sign-up', async () => {
    const vincent = await signUp('builder@api.test');
    await platform.staff.tx((q) => platform.switches.set(q, 'signups', false, null, new Date()));
    try {
      expect(await call('GET', '/v1/auth/sign-up')).toEqual({ status: 200, json: { open: false } });
      const made = await call('POST', '/v1/auth/workspaces', { name: 'Fictional Hire Co' }, vincent);
      expect(made).toMatchObject({ status: 201, json: { workspaceName: 'Fictional Hire Co', role: 'owner' } });
      const ws = (made.json as { tenantId: string }).tenantId;
      await platform.access.settle();

      const invited = await call(
        'POST',
        `/v1/workspaces/${ws}/commands/members.invite`,
        { email: 'Client@Fictional.test', role: 'client' },
        vincent,
      );
      expect(invited.status).toBe(200);
      const token = (invited.json as { result: { token: string } }).result.token;

      expect(await call('GET', `/v1/auth/invitations/${token}`)).toEqual({
        status: 200,
        json: { workspaceName: 'Fictional Hire Co', email: 'client@fictional.test' },
      });
      expect((await call('POST', '/v1/auth/invitations/join', { token, displayName: 'Amina', password: 'short' })).json).toMatchObject({
        code: 'VALIDATION_FAILED',
      });
      const joined = await call('POST', '/v1/auth/invitations/join', { token, displayName: 'Amina Client', password: PASS });
      expect(joined).toMatchObject({ status: 201, json: { workspaceId: ws } });
      const session = (joined.json as { token: string }).token;
      const me = (await call('GET', '/v1/auth/me', undefined, session)).json as { user: { email: string }; workspaces: unknown[] };
      // The client is in the client's workspace only: joining made no workspace of their own.
      expect(me).toMatchObject({ user: { email: 'client@fictional.test' }, workspaces: [{ tenantId: ws, role: 'client' }] });
      const access = await call('POST', `/v1/workspaces/${ws}/commands/workspace.myAccess`, {}, session);
      expect((access.json as { result: { capabilities: string[] } }).result.capabilities).toEqual([]);

      // A used link, or one for someone who already has an account, does not make a login.
      expect(await call('GET', `/v1/auth/invitations/${token}`)).toMatchObject({ status: 404 });
      expect((await call('POST', '/v1/auth/invitations/join', { token, displayName: 'Again', password: PASS })).status).toBe(404);
      const second = await call(
        'POST',
        `/v1/workspaces/${ws}/commands/members.invite`,
        { email: 'builder@api.test', role: 'member' },
        vincent,
      );
      const again = (second.json as { result: { token: string } }).result.token;
      expect(await call('POST', '/v1/auth/invitations/join', { token: again, displayName: 'Vincent', password: PASS })).toMatchObject({
        status: 409,
        json: { code: 'CONFLICT' },
      });
    } finally {
      await platform.staff.tx((q) => platform.switches.set(q, 'signups', true, null, new Date()));
    }
  });
});
