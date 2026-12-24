import { z } from 'zod';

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
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Requests per minute per client for sign-in and sign-up. */
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).max(10_000).default(10),
});

export type ApiConfig = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): ApiConfig {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  if (r.data.ALLOW_PRIVATE_NETWORKS === 'true' && r.data.NODE_ENV === 'production')
    throw new Error('ALLOW_PRIVATE_NETWORKS must not be set in production');
  return r.data;
}
