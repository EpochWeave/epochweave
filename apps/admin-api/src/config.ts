import { z } from 'zod';
import { checkSchemaEnvironment, schemaEnvironment } from '@ew/runtime/server';

/** Every setting comes from the environment and is checked at start-up (ADR 0031). */
const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  /** Private by default: put the console behind a VPN or a proxy with an allowlist. */
  HOST: z.string().default('127.0.0.1'),
  /** For work that spans workspaces: ew_console in production, which has the staff's tables and no records. */
  DATABASE_SYSTEM_URL: z.url(),
  DATABASE_APP_URL: z.url(),
  ...schemaEnvironment,
  OPENFGA_URL: z.url(),
  OPENFGA_STORE: z.string().min(1).max(64).default('epochweave'),
  OPENFGA_TOKEN: z.string().min(1).optional(),
  /** Seals staff authenticator keys: required, since staff two-factor is required. */
  SECRETS_KEYS: z.string().min(1),
  NODE_ENV: z.string().default('development'),
  MODULE_REGISTRY: z.string().min(1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Where the console's web app is served: invite links point here, and only it may call. */
  ADMIN_WEB_URL: z.url().default('http://localhost:5174'),
  /** The registry's Ed25519 private key (PEM; \n accepted). Approvals sign with it (ADR 0030). */
  REGISTRY_SIGNING_KEY: z.string().optional(),
  /** Addresses or ranges allowed to call, comma-separated (e.g. 10.0.0.0/8,203.0.113.7). Unset: any. */
  ADMIN_ALLOWED_IPS: z.string().optional(),
  /** Session cookies need https; "false" only for local http development. */
  COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
  /** Where the customer web app is served: password reset links staff send point here. */
  CUSTOMER_WEB_URL: z.url().default('http://localhost:5173'),
  /** Mail for customers (reset links, ownership and deletion notices). Unset: logged; refused in production. */
  SMTP_URL: z.url().optional(),
  MAIL_FROM: z.string().min(3).max(320).default('EpochWeave <no-reply@localhost>'),
  /** Development only: connector tests may call private addresses and plain http. Refused in production. */
  ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).default('false'),
  /** The connector library added to the console as drafts at start (ADR 0042). Empty: none. */
  CONNECTOR_LIBRARY_DIR: z.string().default('connectors/library'),
  /** Sign-in attempts per minute per address. */
  SIGN_IN_RATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(10),
});

export type AdminConfig = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): AdminConfig {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  checkSchemaEnvironment(r.data);
  if (r.data.NODE_ENV === 'production' && r.data.COOKIE_SECURE !== 'true') throw new Error('COOKIE_SECURE must be true in production');
  if (r.data.NODE_ENV === 'production' && !r.data.ADMIN_WEB_URL.startsWith('https://'))
    throw new Error('ADMIN_WEB_URL must be https in production');
  if (r.data.NODE_ENV === 'production' && r.data.SMTP_URL === undefined)
    throw new Error('SMTP_URL is needed in production: staff send customers reset links and notices by email');
  if (r.data.NODE_ENV === 'production' && !r.data.CUSTOMER_WEB_URL.startsWith('https://'))
    throw new Error('CUSTOMER_WEB_URL must be https in production');
  if (r.data.NODE_ENV === 'production' && r.data.ALLOW_PRIVATE_NETWORKS === 'true')
    throw new Error('ALLOW_PRIVATE_NETWORKS must not be set in production');
  return r.data;
}

/** What the HTTP app needs. */
export type AppConfig = Pick<AdminConfig, 'ADMIN_WEB_URL' | 'COOKIE_SECURE' | 'SIGN_IN_RATE_LIMIT'> &
  Partial<Pick<AdminConfig, 'ADMIN_ALLOWED_IPS'>>;
