import { z } from 'zod';
import { optionalSecret } from '@ew/runtime/http';

const schema = z.object({
  DATABASE_OWNER_URL: z.url(),
  DATABASE_APP_URL: z.url(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  RELAY_IDLE_MS: z.coerce.number().int().min(10).max(60_000).default(500),
  RELAY_RETRY_EVERY_MS: z.coerce.number().int().min(1000).max(3_600_000).default(30_000),
  OPENFGA_URL: z.url(),
  OPENFGA_STORE: z.string().min(1).max(64).default('epochweave'),
  OPENFGA_TOKEN: z.string().min(1).optional(),
  /** How often queued permission changes are applied to OpenFGA (the API also applies them at once). */
  AUTHZ_FLUSH_EVERY_MS: z.coerce.number().int().min(100).max(600_000).default(5_000),
  /** Directory of the development module registry (packages in production). */
  MODULE_REGISTRY: z.string().min(1),
  /** Platform connectors: a folder of connector JSON files (ADR 0038). */
  CONNECTORS_DIR: z.string().min(1).default('connectors'),
  /** The platform's OAuth apps for connectors, JSON: {"<connector>":{"clientId":"…","clientSecret":"…"}}. */
  CONNECTOR_OAUTH_APPS: z.string().optional(),
  /** Where the web app is served, for links in the notifications workflows send. */
  WEB_URL: z.url().default('http://localhost:5173'),
  SECRETS_KEYS: z.string().min(1).optional(),
  /** Fetch published exchange rates daily (ADR 0026). "off": workspaces type their rates. */
  FX_FETCH: z.enum(['on', 'off']).default('on'),
  /** The registry's public key (PEM; newlines may be written as \n): marketplace modules it signed run here. */
  REGISTRY_PUBLIC_KEY: z.string().optional(),
  /** Where rates come from: the public Frankfurter API, or a self-hosted copy. */
  FX_PROVIDER_URL: z.url().default('https://api.frankfurter.dev'),
  /** Development only: connections may reach private addresses and plain http. Refused in production. */
  ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).default('false'),
  NODE_ENV: z.string().default('development'),
  /** S3-compatible storage for files (ADR 0046), such as https://<account>.r2.cloudflarestorage.com. Unset: no files. */
  FILES_ENDPOINT: z.url().optional(),
  FILES_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
    .optional(),
  FILES_REGION: z.string().min(1).default('auto'),
  FILES_ACCESS_KEY_ID: z.string().min(1).optional(),
  FILES_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** How often pictures are prepared, and storage is emptied of files that are gone. */
  FILES_TICK_MS: z.coerce.number().int().min(100).max(60_000).default(1_000),
  /** How often due schedules fire. */
  SCHEDULE_TICK_MS: z.coerce.number().int().min(1000).max(300_000).default(15_000),
  /** How often connector triggers are checked for being due (each has its own interval, at least a minute). */
  CONNECTOR_POLL_TICK_MS: z.coerce.number().int().min(1000).max(300_000).default(20_000),
  /** How often workspaces whose triggers missed a metadata change are synced again. */
  TRIGGER_HEAL_MS: z.coerce.number().int().min(10_000).max(3_600_000).default(300_000),
  /** How often due workflow runs are picked up. */
  WORKFLOW_TICK_MS: z.coerce.number().int().min(50).max(60_000).default(500),
  /** How often the next records are worked out after a calculation changed. */
  RECALCULATIONS_TICK_MS: z.coerce.number().int().min(50).max(60_000).default(500),
  /** How often requests to load, reset or remove sample data are picked up. */
  SAMPLE_DATA_TICK_MS: z.coerce.number().int().min(100).max(60_000).default(1_000),
  RELAY_BATCH: z.coerce.number().int().min(1).max(10_000).default(100),
  /** How often the worker checks whether today's rates are in (it fetches once a day). */
  /** Port for /health/live, /health/ready and /metrics. Unset: no HTTP server. */
  HEALTH_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  HEALTH_HOST: z.string().default('0.0.0.0'),
  /** Bearer secret for /metrics (Prometheus). Unset or empty: no metrics endpoint. */
  METRICS_TOKEN: optionalSecret(24),
  /** How often workspaces past their deletion date are deleted. */
  PURGE_EVERY_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(3_600_000),
  /** How often the outbox backlog is measured for metrics. */
  BACKLOG_EVERY_MS: z.coerce.number().int().min(1000).max(3_600_000).default(15_000),
  FX_CHECK_EVERY_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(3_600_000),
});

export type WorkerConfig = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): WorkerConfig {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  if (r.data.ALLOW_PRIVATE_NETWORKS === 'true' && r.data.NODE_ENV === 'production')
    throw new Error('ALLOW_PRIVATE_NETWORKS must not be set in production');
  if (r.data.NODE_ENV === 'production') {
    if (r.data.SECRETS_KEYS === undefined) throw new Error('SECRETS_KEYS is needed in production: connection secrets are sealed with it');
    for (const url of [r.data.DATABASE_OWNER_URL, r.data.DATABASE_APP_URL])
      if (new URL(url).password === '') throw new Error('Database URLs need a password in production');
  }
  return r.data;
}
