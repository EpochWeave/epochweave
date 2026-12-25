import { createHash } from 'node:crypto';
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet, type JWTPayload } from 'jose';
import { z } from 'zod';
import { DomainError, randomToken, sha256, type Clock } from '@ew/shared/utils';
import type { TenantDatabase } from '@ew/platform/tenancy';

/** A sign-on provider the operator configured (ADR 0027). */
export interface OidcProvider {
  /** Short id in URLs: lower case letters, digits and dashes. */
  readonly id: string;
  /** Shown on the button: "Continue with <name>". */
  readonly name: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret?: string;
}

export const oidcProvidersSchema = z
  .array(
    z.object({
      id: z.string().regex(/^[a-z0-9-]{1,32}$/),
      name: z.string().min(1).max(60),
      issuer: z.url(),
      clientId: z.string().min(1).max(300),
      clientSecret: z.string().min(1).max(500).optional(),
    }),
  )
  .max(20);

/** What a provider vouched for about the person signing in. */
export interface OidcIdentity {
  readonly provider: string;
  readonly subject: string;
  readonly email: string | undefined;
  readonly emailVerified: boolean;
  readonly name: string | undefined;
}

type Fetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const discoverySchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
});
type Discovery = z.infer<typeof discoverySchema>;

const STATE_MINUTES = 10;
const CACHE_MS = 10 * 60_000;

/**
 * OpenID Connect sign-on: the authorization code flow with PKCE, a state and a nonce. The ID token's
 * signature is checked against the provider's published keys, with its issuer, audience, expiry and
 * nonce. Nothing here signs anyone in: the identity service does, from what this returns.
 */
export class OidcSignOn {
  private readonly byId: ReadonlyMap<string, OidcProvider>;
  private readonly discovery = new Map<string, { at: number; doc: Discovery }>();
  private readonly keys = new Map<string, { at: number; set: JSONWebKeySet }>();

  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock,
    providers: readonly OidcProvider[],
    /** Where providers send people back: `<redirectBase>/<provider id>`. */
    private readonly redirectBase: string,
    private readonly fetchFn: Fetch = (url, init) => fetch(url, init),
  ) {
    this.byId = new Map(providers.map((p) => [p.id, p]));
  }

  /** The providers to offer on the sign-in page. */
  providers(): { id: string; name: string }[] {
    return [...this.byId.values()].map((p) => ({ id: p.id, name: p.name }));
  }

  redirectUri(providerId: string): string {
    return `${this.redirectBase.replace(/\/$/, '')}/${providerId}`;
  }

  /** Where to send the browser to sign in with a provider. */
  async start(providerId: string, returnTo?: string): Promise<{ url: string }> {
    const p = this.provider(providerId);
    const d = await this.discover(p);
    const state = randomToken(24);
    const nonce = randomToken(24);
    const verifier = randomToken(48);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const safeReturn = returnTo !== undefined && /^\/(?!\/)[^\s\\]{0,500}$/.test(returnTo) ? returnTo : null;
    await this.query(
      'INSERT INTO ew.oidc_states (state_hash, provider, nonce, verifier, return_to, expires_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [sha256(state), p.id, nonce, verifier, safeReturn, new Date(this.clock.now().getTime() + STATE_MINUTES * 60_000).toISOString()],
    );
    const url = new URL(d.authorization_endpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', p.clientId);
    url.searchParams.set('redirect_uri', this.redirectUri(p.id));
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return { url: url.toString() };
  }

  /** Finish a sign-on: the state is used once; the code is exchanged and the ID token checked. */
  async complete(providerId: string, code: string, state: string): Promise<{ identity: OidcIdentity; returnTo?: string }> {
    const p = this.provider(providerId);
    const fail = new DomainError('UNAUTHENTICATED', 'The sign-on did not complete; try again');
    const row = (
      await this.query<{ provider: string; nonce: string; verifier: string; return_to: string | null; expires_at: Date }>(
        'DELETE FROM ew.oidc_states WHERE state_hash = $1 RETURNING provider, nonce, verifier, return_to, expires_at',
        [sha256(state)],
      )
    ).rows[0];
    if (!row || row.provider !== p.id || new Date(row.expires_at) <= this.clock.now()) throw fail;
    const d = await this.discover(p);
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri(p.id),
      client_id: p.clientId,
      code_verifier: row.verifier,
      ...(p.clientSecret !== undefined ? { client_secret: p.clientSecret } : {}),
    });
    const res = await this.fetchFn(d.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString(),
    });
    if (!res.ok) throw fail;
    const tokens = z.object({ id_token: z.string() }).safeParse(await res.json());
    if (!tokens.success) throw fail;
    const claims = await this.verify(p, d, tokens.data.id_token).catch(() => {
      throw fail;
    });
    if (claims.nonce !== row.nonce || typeof claims.sub !== 'string' || claims.sub.length === 0) throw fail;
    const email = typeof claims.email === 'string' ? claims.email : undefined;
    const name = typeof claims.name === 'string' ? claims.name : undefined;
    return {
      identity: { provider: p.id, subject: claims.sub, email, emailVerified: claims.email_verified === true, name },
      ...(row.return_to !== null ? { returnTo: row.return_to } : {}),
    };
  }

  private provider(id: string): OidcProvider {
    const p = this.byId.get(id);
    if (!p) throw new DomainError('NOT_FOUND', 'No such sign-on provider');
    return p;
  }

  private async verify(p: OidcProvider, d: Discovery, idToken: string): Promise<JWTPayload> {
    const check = async (set: JSONWebKeySet) =>
      (
        await jwtVerify(idToken, createLocalJWKSet(set), {
          issuer: p.issuer.replace(/\/$/, '') === d.issuer.replace(/\/$/, '') ? d.issuer : p.issuer,
          audience: p.clientId,
          currentDate: this.clock.now(),
          clockTolerance: 60,
        })
      ).payload;
    try {
      return await check(await this.jwks(d, false));
    } catch (e) {
      // A provider that rotated its keys: fetch them again, once.
      if ((e as { code?: string }).code !== 'ERR_JWKS_NO_MATCHING_KEY') throw e;
      return check(await this.jwks(d, true));
    }
  }

  private async discover(p: OidcProvider): Promise<Discovery> {
    const hit = this.discovery.get(p.id);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.doc;
    const res = await this.fetchFn(`${p.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
    const doc = res.ok ? discoverySchema.safeParse(await res.json()) : undefined;
    if (!doc?.success || doc.data.issuer.replace(/\/$/, '') !== p.issuer.replace(/\/$/, ''))
      throw new DomainError('UPSTREAM_FAILED', `${p.name} sign-on is not reachable right now`);
    this.discovery.set(p.id, { at: Date.now(), doc: doc.data });
    return doc.data;
  }

  private async jwks(d: Discovery, fresh: boolean): Promise<JSONWebKeySet> {
    const hit = this.keys.get(d.jwks_uri);
    if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.set;
    const res = await this.fetchFn(d.jwks_uri);
    const set = res.ok ? ((await res.json()) as JSONWebKeySet) : undefined;
    if (!set || !Array.isArray(set.keys)) throw new DomainError('UPSTREAM_FAILED', 'The sign-on provider’s keys are not reachable');
    this.keys.set(d.jwks_uri, { at: Date.now(), set });
    return set;
  }

  private query<R extends object = Record<string, unknown>>(sql: string, params: unknown[]): Promise<{ rows: R[] }> {
    return this.db.app.query<R>(sql, params);
  }
}
