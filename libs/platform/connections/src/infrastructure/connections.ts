import nodemailer from 'nodemailer';
import type { SecretBox } from '@ew/platform/secrets';
import { jsonb, type TableRow, type TenantDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { DomainError, systemClock, type Clock } from '@ew/shared/utils';
import {
  connectionInputSchema,
  connectorConfigSchema,
  httpConfigSchema,
  smtpConfigSchema,
  type Connection,
  type ConnectionInput,
  type ConnectorConfig,
  type HttpConfig,
  type SmtpConfig,
} from '../domain/connection';
import { safeRequest, vetHost, type NetworkOptions } from './safe-http';

export interface HttpCall {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path under the base URL, e.g. "/orders/42". */
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
  /** JSON body (objects and arrays are sent as application/json). */
  readonly body?: unknown;
  /** Sent as Idempotency-Key so APIs that support it never act twice. */
  readonly idempotencyKey?: string;
  /**
   * For platform callers only (such as the AI gateway, whose calls run long): a longer time limit
   * than the connection's own, up to three minutes. Workflow steps never set it.
   */
  readonly timeoutMs?: number;
  /** For platform callers only, with `onText`: how long an answer may take in all while it keeps arriving, up to ten minutes. */
  readonly longestMs?: number;
  /** For platform callers only: hears the text of a successful answer as it arrives. */
  readonly onText?: (piece: string) => void;
}

export interface HttpResult {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: Readonly<Record<string, string>>;
  /** Parsed JSON when the response is JSON, else text. */
  readonly body: unknown;
}

export interface EmailMessage {
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  /** Stable id so a resent message can be recognised as the same one. */
  readonly messageId?: string;
  /** PDFs to send with it. */
  readonly attachments?: readonly { readonly name: string; readonly bytes: Uint8Array }[];
}

const MAX_RESPONSE = 1_000_000;
const MAX_RECIPIENTS = 50;
const EMAIL = /^[^\s@<>]{1,64}@[^\s@<>]{1,255}\.[^\s@<>]{2,}$/;
const context = (tenantId: string, key: string): string => `tenant/${tenantId}/connection/${key}`;
const tokenContext = (tenantId: string, key: string): string => `tenant/${tenantId}/connection/${key}/tokens`;

/** Sign-in tokens of a connector connection (sealed at rest, never returned by commands). */
export interface ConnectorTokens {
  readonly accessToken: string;
  readonly refreshToken?: string;
  /** ISO time the access token stops working, if known. */
  readonly expiresAt?: string;
}
/** What may be shown about a sign-in. */
export interface TokenInfo {
  readonly signedInAt?: string;
  readonly expiresAt?: string;
  readonly scope?: string;
  readonly by?: string;
}
/** Headers the connection owns; callers may not set them. */
const RESERVED = new Set(['authorization', 'cookie', 'host', 'content-length', 'idempotency-key', 'x-api-key']);

type Row = TableRow<'ew.connections'>;

const toConnection = (r: Row): Connection => {
  const info = r.token_info as TokenInfo;
  return {
    key: r.key,
    kind: r.kind as Connection['kind'],
    name: r.name,
    config: r.config as unknown as HttpConfig | SmtpConfig | ConnectorConfig,
    secretsSet: r.secrets_set,
    version: r.version,
    updatedAt: new Date(r.updated_at).toISOString(),
    ...(r.kind === 'connector' && info.signedInAt !== undefined ? { signIn: info } : {}),
  };
};

/**
 * Workspace connections to outside systems, and the only way platform code calls them. Secrets
 * are sealed at rest, write-only through the API, and added to requests here; every request goes
 * through the network guard (no private or reserved addresses).
 */
export class Connections {
  constructor(
    private readonly db: TenantDatabase,
    private readonly box: SecretBox | undefined,
    private readonly opts: NetworkOptions & { readonly clock?: Clock } = {},
  ) {}

  private get clock(): Clock {
    return this.opts.clock ?? systemClock;
  }

  async list(tenantId: string): Promise<Connection[]> {
    return this.db.tx(tenantId, async (q) => (await q.selectFrom('ew.connections').selectAll().orderBy('key').execute()).map(toConnection));
  }

  /**
   * Create a connection or change one (pass the version you read). Secrets given replace the
   * stored ones; omitted secrets stay as they were.
   */
  async define(tenantId: string, input: ConnectionInput, actor: Actor, expectedVersion?: number): Promise<Connection> {
    const c = connectionInputSchema.parse(input);
    if (c.kind === 'http') {
      const u = new URL(c.config.baseUrl);
      if (u.protocol !== 'https:' && !this.opts.allowPrivateNetworks)
        throw new DomainError('VALIDATION_FAILED', 'Use an https URL', { field: 'config.baseUrl' });
      if (u.username || u.password)
        throw new DomainError('VALIDATION_FAILED', 'Put credentials in the secrets, not in the URL', { field: 'config.baseUrl' });
    }
    const now = this.clock.now();
    return this.db.tx(tenantId, async (q) => {
      const cur = await q.selectFrom('ew.connections').selectAll().where('key', '=', c.key).forUpdate().executeTakeFirst();
      if (cur && cur.kind !== c.kind)
        throw new DomainError('CONFLICT', `${c.key} is a ${cur.kind} connection; remove it first to change its kind`);
      if (cur && c.kind === 'connector') {
        const old = connectorConfigSchema.parse(cur.config);
        if (old.connector !== c.config.connector || old.source !== c.config.source)
          throw new DomainError('CONFLICT', `${c.key} connects to ${old.connector}; remove it first to connect something else`);
      }
      if (cur && expectedVersion !== cur.version)
        throw new DomainError('CONFLICT', `${c.key} changed since you read it (now version ${String(cur.version)})`);
      if (!cur && expectedVersion !== undefined) throw new DomainError('NOT_FOUND', `No connection ${c.key}`);
      let secrets = cur?.secrets ?? null;
      let set = cur?.secrets_set ?? [];
      const given = Object.fromEntries(Object.entries(c.secrets ?? {}).filter(([, v]) => v !== undefined && v !== ''));
      if (Object.keys(given).length > 0) {
        if (!this.box) throw new DomainError('NOT_CONFIGURED', 'Connections with secrets need SECRETS_KEYS to be configured');
        const merged = {
          ...(secrets ? (JSON.parse(this.box.open(secrets, context(tenantId, c.key))) as Record<string, string>) : {}),
          ...given,
        };
        secrets = this.box.seal(JSON.stringify(merged), context(tenantId, c.key));
        set = Object.keys(merged).sort();
      }
      // A new environment, app, permissions or secret makes the old tokens wrong: sign in again.
      const resetTokens =
        cur !== undefined &&
        c.kind === 'connector' &&
        (Object.keys(given).length > 0 || signInChanged(connectorConfigSchema.parse(cur.config), c.config));
      const values = {
        name: c.name,
        config: jsonb(c.config),
        secrets,
        secrets_set: set,
        updated_at: now,
        updated_by: jsonb(actor),
        ...(resetTokens ? { tokens: null, token_info: jsonb({}) } : {}),
      };
      const row = cur
        ? await q
            .updateTable('ew.connections')
            .set((eb) => ({ ...values, version: eb('version', '+', 1) }))
            .where('tenant_id', '=', tenantId)
            .where('key', '=', c.key)
            .returningAll()
            .executeTakeFirstOrThrow()
        : await q
            .insertInto('ew.connections')
            .values({ tenant_id: tenantId, key: c.key, kind: c.kind, ...values })
            .returningAll()
            .executeTakeFirstOrThrow();
      return toConnection(row);
    });
  }

  async remove(tenantId: string, key: string): Promise<void> {
    const r = await this.db.tx(tenantId, (q) => q.deleteFrom('ew.connections').where('key', '=', key).executeTakeFirst());
    if (r.numDeletedRows === 0n) throw new DomainError('NOT_FOUND', `No connection ${key}`);
  }

  private async load(tenantId: string, key: string, kind: Connection['kind']): Promise<{ row: Row; secrets: Record<string, string> }> {
    const row = await this.db.tx(tenantId, (q) => q.selectFrom('ew.connections').selectAll().where('key', '=', key).executeTakeFirst());
    if (!row) throw new DomainError('NOT_FOUND', `No connection ${key}`);
    if (row.kind !== kind) throw new DomainError('VALIDATION_FAILED', `${key} is a ${row.kind} connection, not ${kind}`);
    let secrets: Record<string, string> = {};
    if (row.secrets) {
      if (!this.box) throw new DomainError('NOT_CONFIGURED', 'SECRETS_KEYS is not configured');
      secrets = JSON.parse(this.box.open(row.secrets, context(tenantId, key))) as Record<string, string>;
    }
    return { row, secrets };
  }

  /**
   * A connector connection with its secrets and tokens opened, for the connector runtime only.
   * Never pass what this returns to a command result.
   */
  async connector(
    tenantId: string,
    key: string,
  ): Promise<{ connection: Connection; config: ConnectorConfig; secrets: Record<string, string>; tokens?: ConnectorTokens }> {
    const { row, secrets } = await this.load(tenantId, key, 'connector');
    return {
      connection: toConnection(row),
      config: connectorConfigSchema.parse(row.config),
      secrets,
      ...(row.tokens ? { tokens: this.openTokens(tenantId, key, row.tokens) } : {}),
    };
  }

  /**
   * Change a connection's tokens under a row lock, so two requests never refresh at once: `fn` gets
   * the tokens as they are now and returns new ones (or undefined to keep them). Tokens never
   * change the connection's version.
   */
  async withTokens<T>(
    tenantId: string,
    key: string,
    fn: (current: ConnectorTokens | undefined) => Promise<{ tokens: ConnectorTokens | null; info: TokenInfo; result: T } | { result: T }>,
  ): Promise<T> {
    if (!this.box) throw new DomainError('NOT_CONFIGURED', 'Connections with secrets need SECRETS_KEYS to be configured');
    const box = this.box;
    return this.db.tx(tenantId, async (q) => {
      const row = await q.selectFrom('ew.connections').select(['tokens', 'kind']).where('key', '=', key).forUpdate().executeTakeFirst();
      if (row?.kind !== 'connector') throw new DomainError('NOT_FOUND', `No connector connection ${key}`);
      const out = await fn(row.tokens ? this.openTokens(tenantId, key, row.tokens) : undefined);
      if ('tokens' in out)
        await q
          .updateTable('ew.connections')
          .set({
            tokens: out.tokens ? box.seal(JSON.stringify(out.tokens), tokenContext(tenantId, key)) : null,
            token_info: jsonb(out.info),
          })
          .where('tenant_id', '=', tenantId)
          .where('key', '=', key)
          .execute();
      return out.result;
    });
  }

  private openTokens(tenantId: string, key: string, sealed: string): ConnectorTokens {
    if (!this.box) throw new DomainError('NOT_CONFIGURED', 'SECRETS_KEYS is not configured');
    return JSON.parse(this.box.open(sealed, tokenContext(tenantId, key))) as ConnectorTokens;
  }

  /** Seal a value for this workspace and purpose (OAuth sign-ins in progress). */
  seal(tenantId: string, purpose: string, value: string): string {
    if (!this.box) throw new DomainError('NOT_CONFIGURED', 'Connections with secrets need SECRETS_KEYS to be configured');
    return this.box.seal(value, `tenant/${tenantId}/${purpose}`);
  }

  open(tenantId: string, purpose: string, sealed: string): string {
    if (!this.box) throw new DomainError('NOT_CONFIGURED', 'SECRETS_KEYS is not configured');
    return this.box.open(sealed, `tenant/${tenantId}/${purpose}`);
  }

  /** Sandboxes try things; they never call outside services (ADR 0029). */
  async refuseInSandbox(tenantId: string): Promise<void> {
    const sandbox = await this.db.tx(tenantId, (q) =>
      q.selectFrom('ew.sandboxes').select('tenant_id').where('tenant_id', '=', tenantId).executeTakeFirst(),
    );
    if (sandbox)
      throw new DomainError('FORBIDDEN', 'Sandboxes do not call outside services; promote the change to the workspace to use it for real');
  }

  /** Call a web API connection. Only paths under its base URL can be reached. */
  async http(tenantId: string, key: string, call: HttpCall): Promise<HttpResult> {
    await this.refuseInSandbox(tenantId);
    const { row, secrets } = await this.load(tenantId, key, 'http');
    const cfg = httpConfigSchema.parse(row.config);
    const base = new URL(cfg.baseUrl.endsWith('/') ? cfg.baseUrl : `${cfg.baseUrl}/`);
    if (/^[a-z][a-z0-9+.-]*:/i.test(call.path) || call.path.startsWith('//'))
      throw new DomainError('VALIDATION_FAILED', 'Give a path under the connection, not a full URL');
    const url = new URL(call.path.replace(/^\//, ''), base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname))
      throw new DomainError('VALIDATION_FAILED', 'The path leaves the connection’s base URL');
    for (const [k, v] of Object.entries(call.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'EpochWeave', ...cfg.headers };
    for (const [k, v] of Object.entries(call.headers ?? {})) {
      if (RESERVED.has(k.toLowerCase())) throw new DomainError('VALIDATION_FAILED', `The ${k} header comes from the connection`);
      headers[k] = v;
    }
    const auth = cfg.auth;
    if (auth.scheme === 'bearer') headers['authorization'] = `Bearer ${need(secrets, 'token', key)}`;
    else if (auth.scheme === 'basic')
      headers['authorization'] =
        `Basic ${Buffer.from(`${need(secrets, 'username', key)}:${secrets['password'] ?? ''}`).toString('base64')}`;
    else if (auth.scheme === 'header') headers[auth.header] = need(secrets, 'value', key);
    else if (auth.scheme === 'query') url.searchParams.set(auth.param, need(secrets, 'value', key));
    if (call.idempotencyKey) headers['idempotency-key'] = call.idempotencyKey;
    let body: string | undefined;
    if (call.body !== undefined && call.method !== 'GET') {
      body = typeof call.body === 'string' ? call.body : JSON.stringify(call.body);
      headers['content-type'] ??= typeof call.body === 'string' ? 'text/plain; charset=utf-8' : 'application/json';
    }
    const res = await safeRequest(
      {
        url: url.toString(),
        method: call.method,
        headers,
        ...(body !== undefined ? { body } : {}),
        timeoutMs: Math.min(Math.max(call.timeoutMs ?? cfg.timeoutMs, cfg.timeoutMs), 180_000),
        maxResponseBytes: MAX_RESPONSE,
        ...(call.onText ? { onText: call.onText } : {}),
        ...(call.longestMs !== undefined ? { longestMs: Math.min(call.longestMs, 600_000) } : {}),
      },
      this.opts,
    );
    const text = res.body.toString('utf8');
    let parsed: unknown = text;
    if (/json/i.test(res.headers['content-type'] ?? '') && text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: pickHeaders(res.headers), body: parsed };
  }

  /** Send an email through an SMTP connection. The server address is checked like any request. */
  async email(tenantId: string, key: string, msg: EmailMessage): Promise<{ messageId: string; accepted: string[] }> {
    await this.refuseInSandbox(tenantId);
    const { row, secrets } = await this.load(tenantId, key, 'smtp');
    const cfg = smtpConfigSchema.parse(row.config);
    const to = [...msg.to];
    const cc = [...(msg.cc ?? [])];
    if (to.length === 0) throw new DomainError('VALIDATION_FAILED', 'Give at least one recipient');
    if (to.length + cc.length > MAX_RECIPIENTS)
      throw new DomainError('VALIDATION_FAILED', `At most ${MAX_RECIPIENTS} recipients per message`);
    const bad = [...to, ...cc].filter((a) => !EMAIL.test(a));
    if (bad.length > 0) throw new DomainError('VALIDATION_FAILED', `Not email addresses: ${bad.join(', ')}`);
    const target = await vetHost(cfg.host, this.opts);
    const transport = nodemailer.createTransport({
      host: target.address,
      port: cfg.port,
      secure: cfg.secure,
      requireTLS: !cfg.secure && !this.opts.allowPrivateNetworks,
      ignoreTLS: false,
      tls: { servername: cfg.host, rejectUnauthorized: !this.opts.allowPrivateNetworks },
      ...(secrets['username'] ? { auth: { user: secrets['username'], pass: secrets['password'] ?? '' } } : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    try {
      const info = (await transport.sendMail({
        from: cfg.fromName ? { name: cfg.fromName, address: cfg.from } : cfg.from,
        to,
        ...(cc.length > 0 ? { cc } : {}),
        subject: msg.subject.slice(0, 500),
        text: msg.text,
        ...(msg.html !== undefined ? { html: msg.html } : {}),
        attachments: (msg.attachments ?? []).map((a) => ({
          filename: a.name,
          content: Buffer.from(a.bytes),
          contentType: 'application/pdf',
        })),
        ...(msg.messageId !== undefined ? { messageId: `<${msg.messageId}@epochweave>` } : {}),
      })) as { messageId: string; accepted: (string | { address: string })[] };
      return { messageId: info.messageId, accepted: info.accepted.map((a) => (typeof a === 'string' ? a : a.address)) };
    } catch (e) {
      throw new DomainError('UPSTREAM_FAILED', `The mail server refused the message: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      transport.close();
    }
  }

  /** Check a connection works: a GET of its base URL, or an SMTP handshake. */
  async test(tenantId: string, key: string): Promise<{ ok: boolean; detail: string }> {
    await this.refuseInSandbox(tenantId);
    const conn = (await this.list(tenantId)).find((c) => c.key === key);
    if (!conn) throw new DomainError('NOT_FOUND', `No connection ${key}`);
    if (conn.kind === 'connector') throw new DomainError('VALIDATION_FAILED', `${key} is tested by its connector`);
    try {
      if (conn.kind === 'http') {
        const r = await this.http(tenantId, key, { method: 'GET', path: '/' });
        return { ok: r.status < 500, detail: `HTTP ${r.status}` };
      }
      const { secrets } = await this.load(tenantId, key, 'smtp');
      const cfg = smtpConfigSchema.parse(conn.config);
      const target = await vetHost(cfg.host, this.opts);
      const t = nodemailer.createTransport({
        host: target.address,
        port: cfg.port,
        secure: cfg.secure,
        requireTLS: !cfg.secure && !this.opts.allowPrivateNetworks,
        tls: { servername: cfg.host, rejectUnauthorized: !this.opts.allowPrivateNetworks },
        ...(secrets['username'] ? { auth: { user: secrets['username'], pass: secrets['password'] ?? '' } } : {}),
      });
      try {
        await t.verify();
      } finally {
        t.close();
      }
      return { ok: true, detail: 'The mail server accepted the connection' };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  }
}

function signInChanged(a: ConnectorConfig, b: ConnectorConfig): boolean {
  return a.environment !== b.environment || a.ownApp !== b.ownApp || [...a.permissions].sort().join() !== [...b.permissions].sort().join();
}

function need(secrets: Record<string, string>, name: string, key: string): string {
  const v = secrets[name];
  if (v === undefined || v === '') throw new DomainError('NOT_CONFIGURED', `Connection ${key} has no ${name} set`);
  return v;
}

/** Response headers worth passing on; never cookies. */
function pickHeaders(h: Readonly<Record<string, string>>): Record<string, string> {
  const keep = ['content-type', 'location', 'etag', 'retry-after', 'x-request-id'];
  return Object.fromEntries(Object.entries(h).filter(([k]) => keep.includes(k)));
}
