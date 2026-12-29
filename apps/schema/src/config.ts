import { z } from 'zod';

const schema = z.object({
  /** The login that owns the tables. No other process has it. */
  DATABASE_OWNER_URL: z.url(),
  /** What the API, the worker and the console call this service with. */
  SCHEMA_TOKEN: z.string().min(24),
  PORT: z.coerce.number().int().min(1).max(65535).default(3200),
  /** Private by default: only the platform's own processes may reach it. */
  HOST: z.string().default('127.0.0.1'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type SchemaConfig = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): SchemaConfig {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return r.data;
}
