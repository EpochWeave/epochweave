import { z } from 'zod';
import { optionalSecret } from '@ew/runtime/http';
import { fileStorage } from '@ew/runtime/server';
import { oidcProvidersSchema, type OidcProvider } from '@ew/platform/identity';

/** Every setting comes from the environment and is checked at start-up. */
const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_OWNER_URL: z.url(),
  DATABASE_APP_URL: z.url(),
  OPENFGA_URL: z.url(),
  /** One OpenFGA store holds every workspace of this deployment. */
  OPENFGA_STORE: z.string().min(1).max(64).default('epochweave'),
  OPENFGA_TOKEN: z.string().min(1).optional(),
  /** Keys that seal secrets at rest: "keyId:base64(32 bytes),..."; the first seals. Needed for webhooks. */
  SECRETS_KEYS: z.string().min(1).optional(),
  /** Fetch published exchange rates daily (ADR 0026). "off": workspaces type their rates. */
  FX_FETCH: z.enum(['on', 'off']).default('on'),
  /** Where rates come from: the public Frankfurter API, or a self-hosted copy. */
  FX_PROVIDER_URL: z.url().default('https://api.frankfurter.dev'),
  /** Development only: connections may reach private addresses and plain http. Refused in production. */
  ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).default('false'),
  NODE_ENV: z.string().default('development'),
  /** Directory of the development module registry (packages in production). */
  MODULE_REGISTRY: z.string().min(1),
  /** Platform connectors: a folder of connector JSON files (ADR 0038). */
  CONNECTORS_DIR: z.string().min(1).default('connectors'),
  /** The platform's OAuth apps for connectors, JSON: {"<connector>":{"clientId":"…","clientSecret":"…"}}. */
  CONNECTOR_OAUTH_APPS: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Where the web app is served; links in account emails and sign-on returns point here. */
  WEB_URL: z.url().default('http://localhost:5173'),
  /** Session cookies only over HTTPS. "false" is for local development and refused in production. */
  COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
  /** The platform's mail server for account emails, e.g. smtps://user:pass@host:465. Unset: logged. */
  SMTP_URL: z.url().optional(),
  MAIL_FROM: z.string().min(3).max(320).default('EpochWeave <no-reply@localhost>'),
  /** S3-compatible storage for files (ADR 0046), such as https://<account>.r2.cloudflarestorage.com. Unset: no files. */
  FILES_ENDPOINT: z.url().optional(),
  FILES_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
    .optional(),
  FILES_REGION: z.string().min(1).default('auto'),
  FILES_ACCESS_KEY_ID: z.string().min(1).optional(),
  FILES_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** Sign-on providers as JSON: [{ id, name, issuer, clientId, clientSecret? }] (ADR 0027). */
  OIDC_PROVIDERS: z.string().optional(),
  /**
   * The registry's Ed25519 public key (PEM; newlines may be written as \n), to install marketplace
   * versions. The private key lives only with the operator console's API (ADR 0031).
   */
  REGISTRY_PUBLIC_KEY: z.string().optional(),
  /** Bearer secret for GET /metrics (Prometheus). Unset or empty: the endpoint answers 404. */
  METRICS_TOKEN: optionalSecret(24),
  /** Log one line per request (method, route, status, time, request id); never bodies or headers. */
  ACCESS_LOG: z.enum(['on', 'off']).default('on'),
  /** Where rate-limit counts live: postgres (shared by every instance) or memory (one process). */
  RATE_LIMIT_STORE: z.enum(['postgres', 'memory']).default('postgres'),
  /** Commands per minute per person or agent in a workspace: reads and writes (ADR 0028). */
  COMMAND_READ_RATE_LIMIT: z.coerce.number().int().min(1).max(1_000_000).default(600),
  COMMAND_WRITE_RATE_LIMIT: z.coerce.number().int().min(1).max(1_000_000).default(120),
  /** Commands per minute in one workspace, everyone together. */
  WORKSPACE_RATE_LIMIT: z.coerce.number().int().min(1).max(10_000_000).default(3000),
  /** Requests per minute per client for sign-in and sign-up. */
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).max(10_000).default(10),
});

export type ApiConfig = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): ApiConfig {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  if (r.data.ALLOW_PRIVATE_NETWORKS === 'true' && r.data.NODE_ENV === 'production')
    throw new Error('ALLOW_PRIVATE_NETWORKS must not be set in production');
  if (r.data.OIDC_PROVIDERS !== undefined) oidcProviders(r.data.OIDC_PROVIDERS);
  if (r.data.NODE_ENV === 'production') productionChecks(r.data);
  return r.data;
}

/** Settings that are fine on a laptop and unsafe on the internet. */
function productionChecks(c: ApiConfig): void {
  if (c.SMTP_URL === undefined) throw new Error('SMTP_URL is needed in production: password resets are sent by email');
  if (fileStorage(c) === undefined)
    throw new Error('FILES_ENDPOINT and the other FILES_ settings are needed in production: records hold files');
  if (c.COOKIE_SECURE !== 'true') throw new Error('COOKIE_SECURE must be true in production');
  if (c.SECRETS_KEYS === undefined) throw new Error('SECRETS_KEYS is needed in production: connection secrets are sealed with it');
  if (!c.WEB_URL.startsWith('https://')) throw new Error('WEB_URL must be https in production');
  if (c.RATE_LIMIT_STORE !== 'postgres')
    throw new Error('RATE_LIMIT_STORE must be postgres in production: limits are shared by every instance');
  for (const url of [c.DATABASE_OWNER_URL, c.DATABASE_APP_URL]) {
    if (new URL(url).password === '') throw new Error('Database URLs need a password in production');
  }
}

/** The configured sign-on providers, checked. */
export function oidcProviders(json: string | undefined): OidcProvider[] {
  if (json === undefined || json.trim() === '') return [];
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('OIDC_PROVIDERS is not valid JSON');
  }
  const r = oidcProvidersSchema.safeParse(raw);
  if (!r.success) throw new Error(`Invalid OIDC_PROVIDERS: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return r.data.map((p) => ({ ...p }));
}

/** What the HTTP app needs; the limits default as in the environment schema. */
export type AppConfig = Pick<ApiConfig, 'AUTH_RATE_LIMIT' | 'WEB_URL'> &
  Partial<
    Pick<
      ApiConfig,
      | 'COOKIE_SECURE'
      | 'METRICS_TOKEN'
      | 'RATE_LIMIT_STORE'
      | 'COMMAND_READ_RATE_LIMIT'
      | 'COMMAND_WRITE_RATE_LIMIT'
      | 'WORKSPACE_RATE_LIMIT'
    >
  >;
