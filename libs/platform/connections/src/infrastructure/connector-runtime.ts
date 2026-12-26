import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { TenantDatabase } from '@ew/platform/tenancy';
import type { Actor, ConnectorAction, ConnectorDefinition, ConnectorParam, ConnectorTrigger } from '@ew/shared/contracts';
import { DomainError, systemClock, type Clock } from '@ew/shared/utils';
import { connectionInputSchema, type Connection, type ConnectorConfig } from '../domain/connection';
import { OAUTH_APP_FIELDS } from '../domain/connector-check';
import {
  actionResult,
  buildRequest,
  ConnectorInputError,
  errorMessage,
  itemsAt,
  normalizeParams,
  pickFields,
  renderVars,
  type BuiltRequest,
} from '../domain/connector-request';
import { readPath, render, renderJson, TemplateError, type TemplateScope } from '../domain/template';
import type { Connections, ConnectorTokens, TokenInfo } from './connections';
import type { ConnectorStore } from './connector-store';
import { safeRequest, type NetworkOptions } from './safe-http';

export interface OAuthApp {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface ConnectorRuntimeOptions extends NetworkOptions {
  readonly clock?: Clock;
  /** The platform's own OAuth app for a connector (set in the console, or from the environment). */
  readonly oauthApp?: (connector: string) => Promise<OAuthApp | undefined>;
  /** Where services send people back after signing in: the web app's /oauth/callback. */
  readonly redirectUri: string;
}

/** The connector and version a workflow step or trigger was made with (ADR 0040). */
export interface StepPin {
  readonly connector: string;
  readonly version: string;
}

/** What running an action gives back. `data` is the action's result, or the service's error message. */
export interface ActionRun {
  readonly ok: boolean;
  readonly status: number;
  readonly data: unknown;
  readonly error?: string;
}

/** A trigger item: its id (for repeats) and the fields workflows see. */
export interface TriggerItem {
  readonly id?: string;
  readonly payload: Record<string, unknown>;
}

/** What a connection can do, for the workflow editor and the assistant (no secrets, no logos). */
export interface ConnectionAbilities {
  readonly connection: string;
  readonly name: string;
  readonly connector: { readonly key: string; readonly name: string; readonly source: 'platform' | 'workspace' };
  readonly actions: readonly {
    readonly key: string;
    readonly name: string;
    readonly description?: string;
    readonly kind: 'read' | 'write';
    readonly destructive: boolean;
    readonly input: readonly ConnectorParam[];
    readonly output: readonly ConnectorParam[];
  }[];
  readonly triggers: readonly {
    readonly key: string;
    readonly name: string;
    readonly description?: string;
    readonly kind: 'poll' | 'webhook';
    readonly input: readonly ConnectorParam[];
    readonly output: readonly ConnectorParam[];
  }[];
}

/** Where a session's tokens are kept: the connection row (under a lock), or memory for a trial. */
export interface TokenStore {
  withTokens<T>(
    fn: (current: ConnectorTokens | undefined) => Promise<{ tokens: ConnectorTokens | null; info: TokenInfo; result: T } | { result: T }>,
  ): Promise<T>;
}

/** A connection ready to send requests: its connector, values, tokens and where tokens are kept. */
export interface ConnectorSession {
  /** The connection's name, for messages. */
  readonly name: string;
  readonly config: ConnectorConfig;
  readonly def: ConnectorDefinition;
  readonly secrets: Record<string, string>;
  readonly tokens: ConnectorTokens | undefined;
  readonly signIn?: TokenInfo;
  /** Fields and secret fields together, as templates read them. */
  readonly fields: Record<string, unknown>;
  readonly baseUrl: string;
  readonly store: TokenStore;
  /** A trial in the console or the CLI: tokens were typed for it, so a refused one is said plainly. */
  readonly trial?: boolean;
}
type Loaded = ConnectorSession;

/** What a trial runs: the connector's test, or one action with its input. */
export type TrialRun = { readonly kind: 'test' } | { readonly kind: 'action'; readonly action: string; readonly input: unknown };

/** Values for a trial: typed for this run only, never stored. */
export interface TrialSettings {
  readonly environment?: string;
  readonly fields?: Readonly<Record<string, string | number | boolean>>;
  readonly secrets?: Readonly<Record<string, string>>;
  /** For sign-in connectors: an access token obtained for the test. */
  readonly accessToken?: string;
}

interface Response {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

const MAX_RESPONSE = 1_000_000;
const SIGN_IN_MINUTES = 10;
/** Refresh a token this long before it expires. */
const EARLY_MS = 60_000;

const hashState = (state: string): string => createHash('sha256').update(state).digest('hex');

/**
 * Runs connectors (ADR 0038): checks connection settings against their connector, signs in
 * (OAuth with PKCE, client credentials, token exchanges), runs actions and trigger requests through
 * the network guard, and reads webhook deliveries. Secrets and tokens never leave this class.
 */
/**
 * The part of running connectors that needs no database (ADR 0038, 0039): building and signing
 * requests, tokens, actions and tests over a session. The console's and the CLI's trials use it
 * directly; ConnectorRuntime adds stored connections.
 */
export class ConnectorEngine {
  protected readonly clock: Clock;

  constructor(protected readonly opts: ConnectorRuntimeOptions) {
    this.clock = opts.clock ?? systemClock;
  }

  /** Whether the platform has its own OAuth app for a connector. */
  async hasPlatformApp(key: string): Promise<boolean> {
    return (await this.opts.oauthApp?.(key)) !== undefined;
  }

  /**
   * Run a definition once with values typed for this run: its test, or one action. Nothing is
   * stored; a sign-in connector uses the access token given. Problems come back as the result.
   */
  async trial(
    definition: ConnectorDefinition,
    settings: TrialSettings,
    run: TrialRun,
  ): Promise<{ ok: boolean; detail: string; status?: number; data?: unknown }> {
    let tokens: ConnectorTokens | undefined = settings.accessToken !== undefined ? { accessToken: settings.accessToken } : undefined;
    const store: TokenStore = {
      withTokens: async (fn) => {
        const out = await fn(tokens);
        if ('tokens' in out) tokens = out.tokens ?? undefined;
        return out.result;
      },
    };
    const config: ConnectorConfig = {
      connector: definition.key,
      source: 'platform',
      ...(settings.environment !== undefined ? { environment: settings.environment } : {}),
      fields: { ...(settings.fields ?? {}) },
      permissions: definition.permissions.map((p) => p.key),
      // A trial signs in with what it is given: an app's keys in the fields, else the platform's app.
      ownApp: settings.fields?.['clientId'] !== undefined,
    };
    try {
      const l = { ...this.session(definition, config, { ...(settings.secrets ?? {}) }, tokens, 'Trial', store), trial: true };
      if (run.kind === 'test') return await this.testSession(l);
      const r = await this.runSession(l, run.action, run.input, {});
      return {
        ok: r.ok,
        status: r.status,
        data: r.data,
        detail: r.ok
          ? `${definition.name} answered ${String(r.status)}`
          : `${definition.name} answered ${String(r.status)}${r.error !== undefined ? `: ${r.error}` : ''}`,
      };
    } catch (e) {
      if (e instanceof DomainError) return { ok: false, detail: e.message };
      throw e;
    }
  }

  /** A session over a definition and a connection's values. */
  protected session(
    def: ConnectorDefinition,
    config: ConnectorConfig,
    secrets: Record<string, string>,
    tokens: ConnectorTokens | undefined,
    name: string,
    store: TokenStore,
    signIn?: TokenInfo,
  ): Loaded {
    const fields: Record<string, unknown> = {};
    for (const f of def.fields) if (f.default !== undefined) fields[f.key] = f.default;
    Object.assign(fields, config.fields, secrets);
    const env = def.environments?.find((e) => e.key === config.environment) ?? def.environments?.[0];
    const rawBase = env?.baseUrl ?? def.baseUrl ?? '';
    const baseUrl = this.text(
      render(rawBase, this.templates({ fields, connection: { environment: config.environment, name } })),
      'the base URL',
    );
    return { name, config, def, secrets, tokens, fields, baseUrl, store, ...(signIn !== undefined ? { signIn } : {}) };
  }

  /** Check a session works: the connector's test, a token, or a GET of the base URL. */
  protected async testSession(l: Loaded): Promise<{ ok: boolean; detail: string }> {
    try {
      if (l.def.test) {
        const res = await this.request(l, l.def.test.request, this.scopeValues(l));
        const ok = l.def.test.okStatus ? l.def.test.okStatus.includes(res.status) : res.ok;
        return {
          ok,
          detail: ok
            ? `${l.def.name} answered ${String(res.status)}`
            : `${l.def.name} answered ${String(res.status)}: ${errorMessage(undefined, res.body) ?? ''}`.trim(),
        };
      }
      const a = l.def.auth;
      if (a.type === 'tokenExchange' || (a.type === 'oauth2' && a.grant === 'clientCredentials')) {
        await this.token(l, true);
        return { ok: true, detail: `${l.def.name} gave a token` };
      }
      if (a.type === 'oauth2' && !l.tokens) return { ok: false, detail: `Sign in to ${l.def.name} first` };
      const res = await this.request(l, { method: 'GET', path: '/' }, this.scopeValues(l));
      return { ok: res.status < 500, detail: `${l.def.name} answered ${String(res.status)}` };
    } catch (e) {
      if (e instanceof DomainError) return { ok: false, detail: e.message };
      return { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Run one action of a session (see ConnectorRuntime.run). */
  protected async runSession(
    l: Loaded,
    actionKey: string,
    rawInput: unknown,
    opts: { readonly readOnly?: boolean; readonly idempotencyKey?: string },
  ): Promise<ActionRun> {
    const action = this.action(l, actionKey);
    if (opts.readOnly === true && action.kind !== 'read')
      throw new DomainError('FORBIDDEN', `${action.name} changes data in ${l.def.name}`);
    const input = this.input(action.input, rawInput);
    const base = this.scopeValues(l, { input });
    const vars = this.safe(() => renderVars(action.vars, this.templates(base)));
    const values = { ...base, vars };
    const headers: Record<string, string> = opts.idempotencyKey !== undefined ? { 'idempotency-key': opts.idempotencyKey } : {};
    const p = action.paginate;
    if (!p) {
      const res = await this.request(l, action.request, values, headers);
      if (!res.ok) return this.failure(action, res);
      return { ok: true, status: res.status, data: actionResult(action, res.body) };
    }
    const items: unknown[] = [];
    let cursor: unknown;
    let next: string | undefined;
    let status = 200;
    for (let page = 0; page < p.maxPages; page++) {
      const query = { ...(action.request.query ?? {}) };
      let path = action.request.path;
      if (p.type === 'cursor' && cursor !== undefined) query[p.param] = asText(cursor);
      if (p.type === 'page') query[p.param] = String(p.start + page);
      if (p.type === 'offset') {
        query[p.param] = String(page * p.limit);
        if (p.limitParam !== undefined) query[p.limitParam] = String(p.limit);
      }
      if (p.type === 'nextUrl' && next !== undefined) path = next;
      const res = await this.request(
        l,
        { ...action.request, path, query: p.type === 'nextUrl' && next !== undefined ? {} : query },
        values,
        headers,
      );
      if (!res.ok) return this.failure(action, res);
      status = res.status;
      const got = itemsAt(res.body, p.itemsPath);
      items.push(...got);
      if (p.type === 'cursor') {
        cursor = readPath(res.body, p.cursorPath);
        if (cursor === undefined || cursor === null || cursor === '') break;
      } else if (p.type === 'nextUrl') {
        const n = readPath(res.body, p.nextPath);
        if (typeof n !== 'string' || n === '') break;
        next = n;
      } else if (got.length === 0 || (p.type === 'offset' && got.length < p.limit)) break;
    }
    const fields = action.output?.fields;
    return { ok: true, status, data: fields && fields.length > 0 ? items.map((i) => pickFields(i, fields)) : items };
  }

  protected action(l: Loaded, key: string): ConnectorAction {
    const action = l.def.actions.find((a) => a.key === key);
    if (!action) throw new DomainError('NOT_FOUND', `${l.def.name} has no action ${key}`);
    if (action.permission !== undefined && !l.config.permissions.includes(action.permission)) {
      const p = l.def.permissions.find((x) => x.key === action.permission);
      throw new DomainError(
        'FORBIDDEN',
        `${l.name} was connected without "${p?.label ?? action.permission}". Add it in Settings > Connections.`,
      );
    }
    return action;
  }

  protected trigger(l: Loaded, key: string): ConnectorTrigger {
    const t = l.def.triggers.find((x) => x.key === key);
    if (!t) throw new DomainError('NOT_FOUND', `${l.def.name} has no trigger ${key}`);
    if (t.permission !== undefined && !l.config.permissions.includes(t.permission))
      throw new DomainError('FORBIDDEN', `${l.name} was connected without the permission ${t.name} needs`);
    return t;
  }

  protected input(params: readonly ConnectorParam[], raw: unknown): Record<string, unknown> {
    try {
      return normalizeParams(params, raw);
    } catch (e) {
      if (e instanceof ConnectorInputError) throw new DomainError('VALIDATION_FAILED', e.message, { problems: e.problems });
      throw e;
    }
  }

  protected scopeValues(l: Loaded, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { fields: l.fields, connection: { environment: l.config.environment, name: l.name }, ...extra };
  }

  protected templates(values: Record<string, unknown>): TemplateScope {
    return { values, now: () => this.clock.now(), uuid: () => randomUUID() };
  }

  /** Template problems at run time (a definition saved before a check existed) become validation errors. */
  protected safe<T>(fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      if (e instanceof TemplateError) throw new DomainError('VALIDATION_FAILED', `The connector has a broken template: ${e.message}`);
      throw e;
    }
  }

  protected text(v: unknown, what: string): string {
    if (typeof v !== 'string' || v === '') throw new DomainError('NOT_CONFIGURED', `${what} came out empty: a field it needs is missing`);
    return v;
  }

  protected assertHttps(url: URL): void {
    if (url.protocol !== 'https:' && !this.opts.allowPrivateNetworks)
      throw new DomainError('VALIDATION_FAILED', `${url.host} must use https`);
  }

  protected failure(action: ConnectorAction, res: Response): ActionRun {
    const message = errorMessage(action, res.body);
    return { ok: false, status: res.status, data: res.body, ...(message !== undefined ? { error: message } : {}) };
  }

  /**
   * Build, sign and send one request; after a 401 with a token, get a new token and try once more.
   */
  protected async request(
    l: Loaded,
    req: ConnectorAction['request'],
    values: Record<string, unknown>,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const tokenBased = l.def.auth.type === 'oauth2' || l.def.auth.type === 'tokenExchange';
    let token = tokenBased ? await this.token(l) : undefined;
    for (let attempt = 0; ; attempt++) {
      const built = this.safe(() => {
        try {
          return buildRequest(req, this.templates({ ...values, auth: { token } }), l.baseUrl, l.def.hosts ?? []);
        } catch (e) {
          if (e instanceof TemplateError) throw e;
          throw new DomainError('VALIDATION_FAILED', e instanceof Error ? e.message : String(e));
        }
      });
      const signed = this.sign(l, built, token);
      const res = await this.send({ ...signed, headers: { ...signed.headers, ...headers } });
      if (res.status !== 401 || !tokenBased || attempt > 0) return res;
      token = await this.token(l, true, token);
    }
  }

  protected sign(l: Loaded, built: BuiltRequest, token: string | undefined): BuiltRequest {
    const a = l.def.auth;
    const headers = { ...built.headers };
    const url = new URL(built.url);
    const values = this.templates({
      fields: l.fields,
      connection: { environment: l.config.environment, name: l.name },
      auth: { token },
    });
    const put = (where: 'header' | 'query', name: string, value: unknown): void => {
      if (typeof value !== 'string' || value === '')
        throw new DomainError('NOT_CONFIGURED', `${l.name} is missing what ${l.def.name} needs to sign in`);
      if (where === 'header') headers[name.toLowerCase()] = value.replace(/[\r\n]/g, '');
      else url.searchParams.set(name, value);
    };
    if (a.type === 'apiKey') put(a.in, a.name, render(a.value, values));
    else if (a.type === 'bearer') {
      const token = render(a.token, values);
      put('header', 'authorization', typeof token === 'string' && token !== '' ? `Bearer ${token}` : undefined);
    } else if (a.type === 'basic') {
      const user = render(a.username, values);
      if (typeof user !== 'string' || user === '') throw new DomainError('NOT_CONFIGURED', `${l.name} has no user name`);
      const pass = render(a.password, values);
      put('header', 'authorization', `Basic ${Buffer.from(`${user}:${typeof pass === 'string' ? pass : ''}`).toString('base64')}`);
    } else if (a.type === 'oauth2' || a.type === 'tokenExchange') {
      const apply = a.apply ?? { in: 'header' as const, name: 'Authorization', value: 'Bearer {{auth.token}}' };
      put(apply.in, apply.name, render(apply.value, values));
    }
    return { ...built, url, headers };
  }

  protected async send(r: BuiltRequest, timeoutMs = 15_000): Promise<Response> {
    const res = await safeRequest(
      {
        url: r.url.toString(),
        method: r.method,
        headers: { accept: 'application/json', 'user-agent': 'EpochWeave', ...r.headers },
        ...(r.body !== undefined ? { body: r.body } : {}),
        timeoutMs,
        maxResponseBytes: MAX_RESPONSE,
      },
      this.opts,
    );
    const text = res.body.toString('utf8');
    const type = res.headers['content-type'] ?? '';
    let body: unknown = text;
    if (/json/i.test(type) || /^\s*[[{]/.test(text)) {
      try {
        body = text === '' ? null : JSON.parse(text);
      } catch {
        body = text;
      }
    } else if (/x-www-form-urlencoded/i.test(type)) body = Object.fromEntries(new URLSearchParams(text));
    return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: res.headers, body };
  }

  // ---- Tokens --------------------------------------------------------------------------------

  /** The OAuth app a session signs in with: the connection's own, or the platform's for the connector. */
  protected async client(l: Loaded): Promise<OAuthApp> {
    const platform = l.config.ownApp ? undefined : await this.opts.oauthApp?.(l.def.key);
    if (platform) return platform;
    const clientId = l.config.fields['clientId'];
    const clientSecret = l.secrets['clientSecret'];
    if (typeof clientId !== 'string' || clientId === '' || clientSecret === undefined)
      throw new DomainError(
        'NOT_CONFIGURED',
        l.config.ownApp ? `${l.name} needs your app's client ID and secret` : `${l.def.name} has no app set up yet; use your own`,
      );
    return { clientId, clientSecret };
  }

  protected scopes(l: Loaded): string[] {
    const chosen = new Set(l.config.permissions);
    return [...new Set(l.def.permissions.filter((p) => chosen.has(p.key)).flatMap((p) => p.scopes ?? []))];
  }

  /** A usable access token: the stored one while it holds, else refreshed or fetched under a lock. */
  protected async token(l: Loaded, force = false, failed?: string): Promise<string> {
    const fresh = (t: ConnectorTokens | undefined): boolean =>
      t !== undefined && (t.expiresAt === undefined || new Date(t.expiresAt).getTime() - EARLY_MS > this.clock.now().getTime());
    if (!force && fresh(l.tokens) && l.tokens) return l.tokens.accessToken;
    const a = l.def.auth;
    return l.store.withTokens(async (current) => {
      // Someone else refreshed while we waited for the lock.
      if (current && fresh(current) && (!force || current.accessToken !== failed)) return { result: current.accessToken };
      let got: { tokens: ConnectorTokens; info: TokenInfo };
      if (a.type === 'tokenExchange') got = await this.exchange(l);
      else if (a.type === 'oauth2' && a.grant === 'clientCredentials')
        got = await this.tokenRequest(l, {
          grant_type: 'client_credentials',
          ...(this.scopes(l).length > 0 ? { scope: this.scopes(l).join(a.scopeSeparator) } : {}),
        });
      else if (a.type === 'oauth2') {
        if (l.trial === true)
          throw new DomainError(
            'NOT_CONFIGURED',
            current ? `${l.def.name} refused the access token` : `${l.def.name} needs an access token for this test`,
          );
        if (!current) throw new DomainError('NOT_CONFIGURED', `Sign in to ${l.def.name} first (Settings > Connections)`);
        if (current.refreshToken === undefined)
          throw new DomainError('NOT_CONFIGURED', `The sign-in to ${l.def.name} has expired; sign in again (Settings > Connections)`);
        const r = await this.tokenRequest(l, { grant_type: 'refresh_token', refresh_token: current.refreshToken });
        // Services that do not rotate refresh tokens keep the old one working.
        got = { tokens: { ...r.tokens, refreshToken: r.tokens.refreshToken ?? current.refreshToken }, info: r.info };
      } else throw new DomainError('VALIDATION_FAILED', `${l.def.name} does not use tokens`);
      const keep = a.type === 'oauth2' && a.grant === 'authorizationCode' ? (l.signIn ?? {}) : {};
      return { tokens: got.tokens, info: { ...keep, ...got.info }, result: got.tokens.accessToken };
    });
  }

  protected async exchange(l: Loaded): Promise<{ tokens: ConnectorTokens; info: TokenInfo }> {
    const a = l.def.auth;
    if (a.type !== 'tokenExchange') throw new DomainError('VALIDATION_FAILED', 'Not a token exchange');
    const built = this.safe(() => {
      try {
        return buildRequest(a.request, this.templates(this.scopeValues(l)), l.baseUrl, l.def.hosts ?? []);
      } catch (e) {
        if (e instanceof TemplateError) throw e;
        throw new DomainError('VALIDATION_FAILED', e instanceof Error ? e.message : String(e));
      }
    });
    const res = await this.send(built);
    if (!res.ok)
      throw new DomainError(
        'UPSTREAM_FAILED',
        `${l.def.name} refused the sign-in (${String(res.status)}): ${errorMessage(undefined, res.body) ?? 'no reason given'}`,
      );
    const token = readPath(res.body, a.tokenPath);
    if (typeof token !== 'string' || token === '') throw new DomainError('UPSTREAM_FAILED', `${l.def.name} answered without a token`);
    const seconds = Number(a.expiresInPath !== undefined ? readPath(res.body, a.expiresInPath) : undefined) || a.expiresInSeconds || 3600;
    const expiresAt = new Date(this.clock.now().getTime() + seconds * 1000).toISOString();
    return { tokens: { accessToken: token, expiresAt }, info: { expiresAt } };
  }

  /** A form post to the OAuth token URL with the client's credentials. */
  protected async tokenRequest(l: Loaded, form: Record<string, string>): Promise<{ tokens: ConnectorTokens; info: TokenInfo }> {
    const a = l.def.auth;
    if (a.type !== 'oauth2') throw new DomainError('VALIDATION_FAILED', 'Not an OAuth connector');
    const client = await this.client(l);
    const url = new URL(this.text(render(a.tokenUrl, this.templates(this.scopeValues(l))), 'the token address'));
    this.assertHttps(url);
    const body = new URLSearchParams(form);
    for (const [k, v] of Object.entries(a.tokenParams ?? {})) {
      const value = render(v, this.templates(this.scopeValues(l)));
      if (value !== undefined) body.set(k, asText(value));
    }
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
    if (a.clientAuth === 'header')
      headers['authorization'] =
        `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`).toString('base64')}`;
    else {
      body.set('client_id', client.clientId);
      body.set('client_secret', client.clientSecret);
    }
    const res = await this.send({ method: 'POST', url, headers, body: body.toString() });
    if (!res.ok)
      throw new DomainError(
        'UPSTREAM_FAILED',
        `${l.def.name} refused the sign-in (${String(res.status)}): ${errorMessage(undefined, res.body) ?? 'no reason given'}`,
      );
    const b = res.body !== null && typeof res.body === 'object' ? (res.body as Record<string, unknown>) : {};
    const accessToken = b['access_token'];
    if (typeof accessToken !== 'string' || accessToken === '')
      throw new DomainError('UPSTREAM_FAILED', `${l.def.name} answered without a token`);
    const seconds = Number(b['expires_in']);
    const expiresAt =
      Number.isFinite(seconds) && seconds > 0 ? new Date(this.clock.now().getTime() + seconds * 1000).toISOString() : undefined;
    const refreshToken = typeof b['refresh_token'] === 'string' && b['refresh_token'] !== '' ? b['refresh_token'] : undefined;
    const scope = typeof b['scope'] === 'string' ? b['scope'] : undefined;
    return {
      tokens: { accessToken, ...(refreshToken !== undefined ? { refreshToken } : {}), ...(expiresAt !== undefined ? { expiresAt } : {}) },
      info: { ...(expiresAt !== undefined ? { expiresAt } : {}), ...(scope !== undefined ? { scope } : {}) },
    };
  }
}

export class ConnectorRuntime extends ConnectorEngine {
  constructor(
    private readonly db: TenantDatabase,
    private readonly connections: Connections,
    private readonly store: ConnectorStore,
    opts: ConnectorRuntimeOptions,
  ) {
    super(opts);
  }

  // ---- Connecting ----------------------------------------------------------------------------

  /**
   * Check a connector connection before it is saved: the connector exists, the environment,
   * fields and secrets fit it, and the permissions are its own (required ones are added).
   * Returns the input to save.
   */
  async checkConnection(tenantId: string, raw: unknown, existing?: Connection): Promise<unknown> {
    const input = connectionInputSchema.parse(raw);
    if (input.kind !== 'connector') return raw;
    const c = input.config;
    // A connection holds the sign-in; workflow steps keep their own versions (ADR 0040).
    const { definition: def, platformApp } = await this.store.get(tenantId, c.source, c.connector);
    const problems: string[] = [];
    if (def.environments) {
      if (c.environment === undefined || !def.environments.some((e) => e.key === c.environment))
        problems.push(`Choose an environment: ${def.environments.map((e) => e.name).join(' or ')}`);
    } else if (c.environment !== undefined) problems.push(`${def.name} has no environments`);
    const oauth = def.auth.type === 'oauth2';
    const ownApp = oauth && (c.ownApp || !platformApp);
    const fields = [...def.fields, ...(ownApp ? OAUTH_APP_FIELDS : [])];
    const secretKeys = new Set(fields.filter((f) => f.type === 'secret').map((f) => f.key));
    const given = Object.entries(input.secrets ?? {}).filter(([, v]) => v !== '');
    for (const [k] of given) if (!secretKeys.has(k)) problems.push(`${k} is not a secret of ${def.name}`);
    for (const k of Object.keys(c.fields)) {
      const f = fields.find((x) => x.key === k);
      if (!f) problems.push(`${def.name} has no field ${k}`);
      else if (f.type === 'secret') problems.push(`${f.label} is a secret: send it with the secrets`);
    }
    for (const f of fields) {
      if (f.type === 'secret') {
        const set = given.some(([k]) => k === f.key) || existing?.secretsSet.includes(f.key) === true;
        if (f.required === true && !set) problems.push(`${f.label} is required`);
        continue;
      }
      const v = c.fields[f.key];
      if (v === undefined || v === '') {
        if (f.required === true && f.default === undefined) problems.push(`${f.label} is required`);
      } else if (f.type === 'select' && !(f.options ?? []).some((o) => o.value === String(v)))
        problems.push(`${f.label} must be one of ${(f.options ?? []).map((o) => o.label).join(', ')}`);
    }
    const known = new Set(def.permissions.map((p) => p.key));
    for (const p of c.permissions) if (!known.has(p)) problems.push(`${def.name} has no permission ${p}`);
    if (problems.length > 0) throw new DomainError('VALIDATION_FAILED', problems.join('; '), { problems });
    const permissions = [...new Set([...c.permissions, ...def.permissions.filter((p) => p.required === true).map((p) => p.key)])];
    return { ...input, config: { ...c, ownApp, permissions } };
  }

  /** The OAuth address to send the person to; the state is bound to the workspace, connection and person. */
  async startSignIn(tenantId: string, key: string, actor: Actor): Promise<{ url: string }> {
    const l = await this.load(tenantId, key);
    const a = l.def.auth;
    if (a.type !== 'oauth2' || a.grant !== 'authorizationCode' || a.authorizeUrl === undefined)
      throw new DomainError('VALIDATION_FAILED', `${l.def.name} does not use sign-in`);
    const client = await this.client(l);
    const userId = personOf(actor);
    const state = `${tenantId}.${randomBytes(24).toString('base64url')}`;
    const verifier = randomBytes(32).toString('base64url');
    const scope = this.scopes(l).join(a.scopeSeparator);
    const values = this.templates(this.scopeValues(l));
    const url = new URL(this.text(render(a.authorizeUrl, values), 'the sign-in address'));
    this.assertHttps(url);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', client.clientId);
    url.searchParams.set('redirect_uri', this.opts.redirectUri);
    url.searchParams.set('state', state);
    if (scope !== '') url.searchParams.set('scope', scope);
    if (a.pkce) {
      url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
      url.searchParams.set('code_challenge_method', 'S256');
    }
    for (const [k, v] of Object.entries(a.authorizeParams ?? {})) {
      const value = render(v, values);
      if (value !== undefined) url.searchParams.set(k, asText(value));
    }
    const now = this.clock.now();
    await this.db.tx(tenantId, async (q) => {
      await q.deleteFrom('ew.connection_sign_ins').where('expires_at', '<', now).execute();
      await q
        .insertInto('ew.connection_sign_ins')
        .values({
          tenant_id: tenantId,
          state_hash: hashState(state),
          connection: key,
          user_id: userId,
          verifier: this.connections.seal(tenantId, 'sign-in', verifier),
          expires_at: new Date(now.getTime() + SIGN_IN_MINUTES * 60_000),
        })
        .execute();
    });
    return { url: url.toString() };
  }

  /** Finish an OAuth sign-in: the state must be this workspace's, unused, fresh and the same person's. */
  async finishSignIn(tenantId: string, state: string, code: string, actor: Actor): Promise<{ connection: string }> {
    const refused = new DomainError('FORBIDDEN', 'This sign-in link is not valid any more. Start the sign-in again.');
    if (!state.startsWith(`${tenantId}.`)) throw refused;
    const row = await this.db.tx(tenantId, (q) =>
      q.deleteFrom('ew.connection_sign_ins').where('state_hash', '=', hashState(state)).returningAll().executeTakeFirst(),
    );
    if (!row || new Date(row.expires_at).getTime() < this.clock.now().getTime() || row.user_id !== personOf(actor)) throw refused;
    const l = await this.load(tenantId, row.connection);
    const a = l.def.auth;
    if (a.type !== 'oauth2') throw refused;
    const verifier = this.connections.open(tenantId, 'sign-in', row.verifier);
    const tokens = await this.tokenRequest(l, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.opts.redirectUri,
      ...(a.pkce ? { code_verifier: verifier } : {}),
    });
    await this.connections.withTokens(tenantId, row.connection, () =>
      Promise.resolve({
        tokens: tokens.tokens,
        info: { ...tokens.info, signedInAt: this.clock.now().toISOString(), by: personOf(actor) },
        result: undefined,
      }),
    );
    return { connection: row.connection };
  }

  /** The connector and newest version behind a connection: what a new workflow step records (ADR 0040). */
  async pin(tenantId: string, key: string): Promise<StepPin> {
    const c = await this.connections.connector(tenantId, key);
    const { definition } = await this.store.get(tenantId, c.config.source, c.config.connector);
    return { connector: definition.key, version: definition.version };
  }

  /** Forget a connection's tokens (people sign in again; token exchanges fetch a new one). */
  async signOut(tenantId: string, key: string): Promise<void> {
    await this.connections.withTokens(tenantId, key, () => Promise.resolve({ tokens: null, info: {}, result: undefined }));
  }

  /** Check a connection works: the connector's test, a token, or a GET of the base URL. */
  async test(tenantId: string, key: string): Promise<{ ok: boolean; detail: string }> {
    await this.connections.refuseInSandbox(tenantId);
    return this.testSession(await this.load(tenantId, key));
  }

  // ---- Actions -------------------------------------------------------------------------------

  /** What each connector connection can do with the permissions it was given. */
  async abilities(tenantId: string, only?: string): Promise<ConnectionAbilities[]> {
    const list = (await this.connections.list(tenantId)).filter((c) => c.kind === 'connector' && (only === undefined || c.key === only));
    const out: ConnectionAbilities[] = [];
    for (const c of list) {
      const config = c.config as ConnectorConfig;
      let def: ConnectorDefinition;
      try {
        def = (await this.store.get(tenantId, config.source, config.connector)).definition;
      } catch (e) {
        if (e instanceof DomainError) continue;
        throw e;
      }
      const allowed = (p: string | undefined): boolean => p === undefined || config.permissions.includes(p);
      out.push({
        connection: c.key,
        name: c.name,
        connector: { key: def.key, name: def.name, source: config.source },
        actions: def.actions
          .filter((a) => allowed(a.permission))
          .map((a) => ({
            key: a.key,
            name: a.name,
            ...(a.description !== undefined ? { description: a.description } : {}),
            kind: a.kind,
            destructive: a.destructive === true,
            input: a.input,
            output: a.output?.fields ?? [],
          })),
        triggers: def.triggers
          .filter((t) => allowed(t.permission))
          .map((t) => ({
            key: t.key,
            name: t.name,
            ...(t.description !== undefined ? { description: t.description } : {}),
            kind: t.kind,
            input: t.input,
            output: t.output,
          })),
      });
    }
    return out;
  }

  /** How a proposed action reads on a confirmation card. Throws when it would not run. */
  async describe(
    tenantId: string,
    key: string,
    actionKey: string,
    input: unknown,
  ): Promise<{ title: string; destructive: boolean; kind: 'read' | 'write' }> {
    const l = await this.load(tenantId, key);
    const action = this.action(l, actionKey);
    this.input(action.input, input);
    return { title: `${l.def.name}: ${action.name} (${l.name})`, destructive: action.destructive === true, kind: action.kind };
  }

  /**
   * Run an action. `readOnly` refuses write actions (the assistant's reads). An answer outside 2xx
   * comes back with ok false and the service's message; the caller decides whether that fails.
   */
  async run(
    tenantId: string,
    key: string,
    actionKey: string,
    rawInput: unknown,
    opts: { readonly readOnly?: boolean; readonly idempotencyKey?: string; readonly pin?: Partial<StepPin> } = {},
  ): Promise<ActionRun> {
    await this.connections.refuseInSandbox(tenantId);
    return this.runSession(await this.load(tenantId, key, opts.pin), actionKey, rawInput, opts);
  }

  // ---- Triggers ------------------------------------------------------------------------------

  /** Run a poll trigger's request and return its items. */
  async poll(
    tenantId: string,
    key: string,
    triggerKey: string,
    settings: unknown,
    state: { lastPolledAt?: string },
    pin?: Partial<StepPin>,
  ): Promise<TriggerItem[]> {
    await this.connections.refuseInSandbox(tenantId);
    const l = await this.load(tenantId, key, pin);
    const t = this.trigger(l, triggerKey);
    if (t.kind !== 'poll') throw new DomainError('VALIDATION_FAILED', `${t.name} is sent by ${l.def.name}; it is not polled`);
    const input = this.input(t.input, settings);
    const base = this.scopeValues(l, { input, state });
    const vars = this.safe(() => renderVars(t.vars, this.templates(base)));
    const res = await this.request(l, t.request, { ...base, vars });
    if (!res.ok)
      throw new DomainError(
        'UPSTREAM_FAILED',
        `${l.def.name} answered ${String(res.status)}: ${errorMessage(undefined, res.body) ?? ''}`.trim(),
      );
    return itemsAt(res.body, t.itemsPath).map((item) => {
      const id = readPath(item, t.idPath);
      return { ...(id !== undefined && id !== null ? { id: asText(id) } : {}), payload: pickFields(item, t.output) };
    });
  }

  /** The poll interval of a trigger, in minutes, or undefined for webhook triggers. */
  async pollInterval(tenantId: string, key: string, triggerKey: string, pin?: Partial<StepPin>): Promise<number | undefined> {
    const l = await this.load(tenantId, key, pin);
    const t = this.trigger(l, triggerKey);
    return t.kind === 'poll' ? t.intervalMinutes : undefined;
  }

  /**
   * Read a webhook delivery for a trigger: check its signature, answer checks such as URL
   * challenges, keep only the declared events, and return the items.
   */
  async webhook(
    tenantId: string,
    key: string,
    triggerKey: string,
    req: { readonly headers: Readonly<Record<string, string>>; readonly body: string },
    pin?: Partial<StepPin>,
  ): Promise<{ respond: unknown } | { items: TriggerItem[] }> {
    const l = await this.load(tenantId, key, pin);
    const t = this.trigger(l, triggerKey);
    if (t.kind !== 'webhook') throw new DomainError('NOT_FOUND', 'No such webhook');
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v]));
    const s = t.signature;
    if (s) {
      const denied = new DomainError('UNAUTHENTICATED', 'The webhook signature is not valid');
      if (s.timestampHeader !== undefined) {
        const ts = Number(headers[s.timestampHeader.toLowerCase()]);
        if (!Number.isFinite(ts) || Math.abs(this.clock.now().getTime() / 1000 - ts) > 300) throw denied;
      }
      const secret = render(s.secret, this.templates({ fields: l.fields }));
      const signed = render(s.signed ?? '{{body}}', this.templates({ fields: l.fields, body: req.body, headers }));
      if (typeof secret !== 'string' || secret === '' || typeof signed !== 'string') throw denied;
      const expected = Buffer.from(createHmac('sha256', secret).update(signed).digest(s.encoding));
      let given = headers[s.header.toLowerCase()] ?? '';
      if (s.prefix !== undefined) {
        if (!given.startsWith(s.prefix)) throw denied;
        given = given.slice(s.prefix.length);
      }
      const g = Buffer.from(given);
      if (g.length !== expected.length || !timingSafeEqual(g, expected)) throw denied;
    }
    let body: unknown;
    try {
      body = /x-www-form-urlencoded/i.test(headers['content-type'] ?? '')
        ? Object.fromEntries(new URLSearchParams(req.body))
        : req.body === ''
          ? {}
          : (JSON.parse(req.body) as unknown);
    } catch {
      throw new DomainError('VALIDATION_FAILED', 'The body must be JSON');
    }
    if (t.respond && asText(readPath(body, t.respond.when.path)) === t.respond.when.equals)
      return { respond: renderJson(t.respond.body, this.templates({ body, headers })) };
    if (t.event) {
      const v = readPath(body, t.event.path);
      const wanted = Array.isArray(t.event.equals) ? t.event.equals : [t.event.equals];
      if (typeof v !== 'string' || !wanted.includes(v)) return { items: [] };
    }
    return {
      items: itemsAt(body, t.itemsPath).map((item) => {
        const id = t.idPath !== undefined ? readPath(item, t.idPath) : undefined;
        return { ...(id !== undefined && id !== null ? { id: asText(id) } : {}), payload: pickFields(item, t.output) };
      }),
    };
  }

  /** A connection with its connector's definition: the version a step was made with, else the newest. */
  private async load(tenantId: string, key: string, pin?: Partial<StepPin>): Promise<Loaded> {
    const c = await this.connections.connector(tenantId, key);
    if (pin?.connector !== undefined && pin.connector !== c.config.connector)
      throw new DomainError(
        'VALIDATION_FAILED',
        `The connection ${key} is for ${c.config.connector}, but this step was made for ${pin.connector}; choose a ${pin.connector} connection`,
      );
    const { definition: def } = await this.store.get(tenantId, c.config.source, c.config.connector, pin?.version);
    const store: TokenStore = { withTokens: (fn) => this.connections.withTokens(tenantId, key, fn) };
    return this.session(def, c.config, c.secrets, c.tokens, c.connection.name, store, c.connection.signIn);
  }
}

/** A value as text for ids, query values and comparisons. */
function asText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  return v === undefined || v === null ? '' : JSON.stringify(v);
}

function personOf(actor: Actor): string {
  if (actor.type === 'user') return actor.id;
  if (actor.type === 'agent') return actor.onBehalfOf;
  throw new DomainError('FORBIDDEN', 'Only people sign in to services');
}
