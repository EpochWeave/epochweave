import { z } from 'zod';
import { optionalSecret } from '@ew/runtime/http';
import { checkPlatformEnvironment, fileStorage, platformEnvironment } from '@ew/runtime/server';
import { oidcProvidersSchema, type OidcProvider } from '@ew/platform/identity';

/** Every setting comes from the environment and is checked at start-up. */
const schema = z.object({
  ...platformEnvironment,
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** Session cookies only over HTTPS. "false" is for local development and refused in production. */
  COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
  /** The platform's mail server for account emails, e.g. smtps://user:pass@host:465. Unset: logged. */
  SMTP_URL: z.url().optional(),
  MAIL_FROM: z.string().min(3).max(320).default('EpochWeave <no-reply@localhost>'),
  /** Sign-on providers as JSON: [{ id, name, issuer, clientId, clientSecret? }] (ADR 0027). */
  OIDC_PROVIDERS: z.string().optional(),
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
  /** Public pages, per client: opened in a minute, and sent in a minute. */
  PUBLIC_READ_RATE_LIMIT: z.coerce.number().int().min(1).max(100_000).default(120),
  PUBLIC_SEND_RATE_LIMIT: z.coerce.number().int().min(1).max(10_000).default(5),
  /** What one public page takes in an hour, from everybody together. */
  PUBLIC_PAGE_HOURLY_LIMIT: z.coerce.number().int().min(1).max(1_000_000).default(300),
});

export type ApiConfig = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): ApiConfig {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  checkPlatformEnvironment(r.data);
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
  if (!c.WEB_URL.startsWith('https://')) throw new Error('WEB_URL must be https in production');
  if (c.RATE_LIMIT_STORE !== 'postgres')
    throw new Error('RATE_LIMIT_STORE must be postgres in production: limits are shared by every instance');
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
      | 'PUBLIC_READ_RATE_LIMIT'
      | 'PUBLIC_SEND_RATE_LIMIT'
      | 'PUBLIC_PAGE_HOURLY_LIMIT'
      | 'WORKSPACE_RATE_LIMIT'
    >
  >;
