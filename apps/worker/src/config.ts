import { z } from 'zod';
import { optionalSecret } from '@ew/runtime/http';
import { checkPlatformEnvironment, platformEnvironment } from '@ew/runtime/server';

const schema = z.object({
  ...platformEnvironment,
  RELAY_IDLE_MS: z.coerce.number().int().min(10).max(60_000).default(500),
  RELAY_RETRY_EVERY_MS: z.coerce.number().int().min(1000).max(3_600_000).default(30_000),
  /** How often queued permission changes are applied to OpenFGA (the API also applies them at once). */
  AUTHZ_FLUSH_EVERY_MS: z.coerce.number().int().min(100).max(600_000).default(5_000),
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
  /** How many workspaces' workflows this worker runs at the same time. */
  WORKFLOW_LANES: z.coerce.number().int().min(1).max(100).default(8),
  /** How often the next records are worked out after a calculation changed. */
  RECALCULATIONS_TICK_MS: z.coerce.number().int().min(50).max(60_000).default(500),
  /** How often requests to load, reset or remove sample data are picked up. */
  SAMPLE_DATA_TICK_MS: z.coerce.number().int().min(100).max(60_000).default(1_000),
  RELAY_BATCH: z.coerce.number().int().min(1).max(10_000).default(100),
  /** Port for /health/live, /health/ready and /metrics. Unset: no HTTP server. */
  HEALTH_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  HEALTH_HOST: z.string().default('0.0.0.0'),
  /** Bearer secret for /metrics (Prometheus). Unset or empty: no metrics endpoint. */
  METRICS_TOKEN: optionalSecret(24),
  /** How often workspaces past their deletion date are deleted. */
  PURGE_EVERY_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(3_600_000),
  /** How often old events and expired sign-in steps are deleted, and how many days they are kept. */
  HOUSEKEEPING_EVERY_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(21_600_000),
  KEEP_EVENTS_DAYS: z.coerce.number().int().min(7).max(3650).default(30),
  /** How often the outbox backlog is measured for metrics. */
  BACKLOG_EVERY_MS: z.coerce.number().int().min(1000).max(3_600_000).default(15_000),
  /** How often the worker looks for workspaces whose reminders of the day are still to be sent. */
  REMINDERS_EVERY_MS: z.coerce.number().int().min(1000).max(3_600_000).default(600_000),
  /** How often the worker checks whether today's rates are in (it fetches once a day). */
  FX_CHECK_EVERY_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(3_600_000),
});

export type WorkerConfig = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): WorkerConfig {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  checkPlatformEnvironment(r.data);
  return r.data;
}
