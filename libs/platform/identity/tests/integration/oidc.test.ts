import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { createHash } from 'node:crypto';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError, FixedClock } from '@ew/shared/utils';
import { IDENTITY_MIGRATIONS, OidcSignOn } from '../../src';

const ISSUER = 'https://id.example.test';
const clock = new FixedClock(new Date('2026-12-20T09:00:00Z'));
let t: TestDatabase;

/** A sign-on provider in memory: discovery, keys and a token endpoint. */
async function fakeProvider() {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const other = await generateKeyPair('RS256');
  const issued = new Map<string, { verifier: string; claims: Record<string, unknown> }>();
  const state: { signWith: CryptoKey; lastAuthorize: URL | undefined; tokenRequests: number } = {
    signWith: privateKey,
    lastAuthorize: undefined,
    tokenRequests: 0,
  };
  const provider = {
    state,
    other: other.privateKey,
    /** The person approves at the provider; it redirects back with a code. */
    approve(authorizeUrl: string, claims: Record<string, unknown>) {
      const u = new URL(authorizeUrl);
      state.lastAuthorize = u;
      const code = `code-${issued.size + 1}`;
      issued.set(code, { verifier: u.searchParams.get('code_challenge') ?? '', claims: { nonce: u.searchParams.get('nonce'), ...claims } });
      return { code, state: u.searchParams.get('state') ?? '' };
    },
    fetch: async (url: string, init?: { method?: string; body?: string }) => {
      const json = (v: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: () => Promise.resolve(v) });
      if (url === `${ISSUER}/.well-known/openid-configuration`)
        return json({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
          jwks_uri: `${ISSUER}/jwks`,
        });
      if (url === `${ISSUER}/jwks`) return json({ keys: [jwk] });
      if (url === `${ISSUER}/token` && init?.method === 'POST') {
        state.tokenRequests++;
        const body = new URLSearchParams(init.body);
        const grant = issued.get(body.get('code') ?? '');
        const challenge = createHash('sha256')
          .update(body.get('code_verifier') ?? '')
          .digest('base64url');
        if (!grant || grant.verifier !== challenge) return json({ error: 'invalid_grant' }, false);
        issued.delete(body.get('code') ?? '');
        const c = { ...grant.claims };
        const aud = (c.aud as string | undefined) ?? 'client-1';
        delete c.aud;
        const idToken = await new SignJWT(c)
          .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
          .setIssuer((c.iss as string | undefined) ?? ISSUER)
          .setAudience(aud)
          .setIssuedAt(Math.floor(clock.now().getTime() / 1000))
          .setExpirationTime(Math.floor(clock.now().getTime() / 1000) + 300)
          .sign(state.signWith);
        return json({ id_token: idToken, access_token: 'x' });
      }
      return json({}, false);
    },
  };
  return provider;
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'OK';
}

beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS]);
});
afterAll(async () => {
  await t.drop();
});

describe('single sign-on (OIDC)', () => {
  it('runs the code flow with PKCE, a state and a nonce, and returns what the provider vouched for', async () => {
    const fake = await fakeProvider();
    const oidc = new OidcSignOn(
      t.db,
      clock,
      [{ id: 'acme', name: 'Acme', issuer: ISSUER, clientId: 'client-1' }],
      'https://app.test/sign-in/sso',
      fake.fetch,
    );
    expect(oidc.providers()).toEqual([{ id: 'acme', name: 'Acme' }]);
    const { url } = await oidc.start('acme', '/w/abc');
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe(`${ISSUER}/authorize`);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'client-1',
      redirect_uri: 'https://app.test/sign-in/sso/acme',
      code_challenge_method: 'S256',
      scope: 'openid email profile',
    });
    const back = fake.approve(url, { sub: 'user-7', email: 'Wanjiru@Acme.test', email_verified: true, name: 'Wanjiru' });
    const done = await oidc.complete('acme', back.code, back.state);
    expect(done).toEqual({
      identity: { provider: 'acme', subject: 'user-7', email: 'Wanjiru@Acme.test', emailVerified: true, name: 'Wanjiru' },
      returnTo: '/w/abc',
    });
    // The state works once.
    expect(await code(oidc.complete('acme', back.code, back.state))).toBe('UNAUTHENTICATED');
  });

  it('refuses a wrong state, provider, audience, issuer, nonce or signature, and an old state', async () => {
    const fake = await fakeProvider();
    const providers = [
      { id: 'acme', name: 'Acme', issuer: ISSUER, clientId: 'client-1' },
      { id: 'beta', name: 'Beta', issuer: ISSUER, clientId: 'client-2' },
    ];
    const oidc = new OidcSignOn(t.db, clock, providers, 'https://app.test/sign-in/sso', fake.fetch);
    const attempt = async (claims: Record<string, unknown>, as = 'acme') => {
      const { url } = await oidc.start('acme');
      const back = fake.approve(url, { sub: 's', ...claims });
      return code(oidc.complete(as, back.code, back.state));
    };
    expect(await code(oidc.complete('acme', 'code', 'made-up-state'))).toBe('UNAUTHENTICATED');
    expect(await attempt({}, 'beta')).toBe('UNAUTHENTICATED');
    expect(await attempt({ aud: 'someone-else' })).toBe('UNAUTHENTICATED');
    expect(await attempt({ iss: 'https://evil.test' })).toBe('UNAUTHENTICATED');
    expect(await attempt({ nonce: 'replayed' })).toBe('UNAUTHENTICATED');
    fake.state.signWith = fake.other;
    expect(await attempt({})).toBe('UNAUTHENTICATED');
    fake.state.signWith = (await fakeProvider()).state.signWith;
    const { url } = await oidc.start('acme', '//evil.test/');
    const back = fake.approve(url, { sub: 's' });
    clock.advance(11 * 60_000);
    expect(await code(oidc.complete('acme', back.code, back.state))).toBe('UNAUTHENTICATED');
    clock.advance(-11 * 60_000);
    expect(await code(oidc.start('nope'))).toBe('NOT_FOUND');
  });

  it('keeps only a same-site return path', async () => {
    const fake = await fakeProvider();
    const oidc = new OidcSignOn(
      t.db,
      clock,
      [{ id: 'acme', name: 'Acme', issuer: ISSUER, clientId: 'client-1' }],
      'https://app.test/sso/',
      fake.fetch,
    );
    const { url } = await oidc.start('acme', '//evil.test/x');
    const back = fake.approve(url, { sub: 's' });
    const done = await oidc.complete('acme', back.code, back.state);
    expect(done.returnTo).toBeUndefined();
    expect(fake.state.lastAuthorize?.searchParams.get('redirect_uri')).toBe('https://app.test/sso/acme');
  });
});
