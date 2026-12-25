import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { sql } from 'kysely';
import { REDACTED_LOG_PATHS } from '@ew/runtime/http';
import { SecretBox } from '@ew/platform/secrets';
import { createPlatform } from '@ew/runtime/server';
import { FrankfurterProvider } from '@ew/platform/data';
import { loadConfig } from './config';
import { PeriodicTask } from './periodic-task';
import { RelayLoop } from './relay-loop';
import { healthServer, WorkerHealth } from './health';
import { Metrics, poolMetrics } from '@ew/runtime/observability';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, redact: REDACTED_LOG_PATHS });
const platform = await createPlatform({
  ownerUrl: config.DATABASE_OWNER_URL,
  appUrl: config.DATABASE_APP_URL,
  ...(config.SECRETS_KEYS ? { secrets: SecretBox.fromEnv(config.SECRETS_KEYS) } : {}),
  ...(config.ALLOW_PRIVATE_NETWORKS === 'true' ? { allowPrivateNetworks: true } : {}),
  openFga: {
    apiUrl: config.OPENFGA_URL,
    storeName: config.OPENFGA_STORE,
    ...(config.OPENFGA_TOKEN ? { apiToken: config.OPENFGA_TOKEN } : {}),
  },
  registryDir: fileURLToPath(new URL(config.MODULE_REGISTRY, `file://${process.cwd()}/`)),
  ...(config.REGISTRY_PUBLIC_KEY !== undefined && config.REGISTRY_PUBLIC_KEY.trim() !== ''
    ? { registryPublicKey: config.REGISTRY_PUBLIC_KEY.replace(/\\n/g, '\n') }
    : {}),
  rateProvider: config.FX_FETCH === 'on' ? new FrankfurterProvider(config.FX_PROVIDER_URL) : null,
});

const health = new WorkerHealth(new Metrics());
poolMetrics(health.metrics, { owner: platform.db.owner, app: platform.db.app });
const relayed = health.metrics.counter('ew_relay_events_total', 'Events relayed, by outcome');
const backlog = health.metrics.gauge('ew_outbox_backlog', 'Events waiting to be relayed');
const backlogAge = health.metrics.gauge('ew_outbox_oldest_seconds', 'Age of the oldest event waiting to be relayed');
/** A periodic task whose successes and failures show in health and metrics. */
const watched =
  (task: string, run: () => Promise<void>): (() => Promise<void>) =>
  async () => {
    await run();
    health.ok(task);
  };
const failed = (task: string, message: string) => (e: unknown) => {
  health.failed(task);
  log.error({ err: e }, message);
};

// Events: record changes reach their handlers, which start workflows.
const relay = new RelayLoop(platform.events, {
  idleMs: config.RELAY_IDLE_MS,
  retryEveryMs: config.RELAY_RETRY_EVERY_MS,
  batch: config.RELAY_BATCH,
  onRound: (r) => {
    health.ok('relay');
    relayed.inc({ outcome: 'published' }, r.published);
    relayed.inc({ outcome: 'handled' }, r.handled);
    relayed.inc({ outcome: 'failed' }, r.failed);
    if (r.published + r.handled + r.failed > 0) log.info(r, 'relay round');
  },
  onError: failed('relay', 'relay round failed'),
});

// Workflows: new, woken and due runs.
const workflows = new PeriodicTask(
  watched('workflows', async () => {
    const r = await platform.workflows.tick();
    if (r.ran > 0) log.debug(r, 'workflow runs');
  }),
  config.WORKFLOW_TICK_MS,
  failed('workflows', 'workflow tick failed'),
);

// Schedules: start the runs that are due; and heal triggers that missed a metadata change.
const schedules = new PeriodicTask(
  watched('schedules', async () => {
    const fired = await platform.triggers.fire();
    if (fired > 0) log.info({ fired }, 'schedules fired');
  }),
  config.SCHEDULE_TICK_MS,
  failed('schedules', 'schedule tick failed'),
);
const heal = new PeriodicTask(
  watched('heal', async () => {
    const healed = await platform.triggers.heal();
    if (healed > 0) log.warn({ healed }, 'workflow triggers re-synced');
  }),
  config.TRIGGER_HEAL_MS,
  failed('heal', 'trigger heal failed'),
);

// Permissions: changes the API could not apply to OpenFGA at once.
const authzFlush = new PeriodicTask(
  watched('authz', async () => {
    const r = await platform.access.flush();
    if (r.error) log.warn(r, 'permission changes not applied yet; will retry');
    else if (r.applied > 0) log.info(r, 'permission changes applied');
  }),
  config.AUTHZ_FLUSH_EVERY_MS,
  failed('authz', 'permission flush failed'),
);

// Exchange rates: once a day, checked hourly and at start-up (ADR 0026). Providers publish on
// business days, so a fetch that brought yesterday's rates is not repeated for twelve hours. A
// failure retries at the next check.
let lastFetch = 0;
const fx = new PeriodicTask(
  watched('fx', async () => {
    if (config.FX_FETCH === 'off') return;
    const today = new Date().toISOString().slice(0, 10);
    const newest = await platform.rates.newestFetchedDay();
    if (newest !== null && (newest >= today || Date.now() - lastFetch < 12 * 3_600_000)) return;
    const r = await platform.refreshRates();
    if (r.failed.length === 0) lastFetch = Date.now();
    if (r.failed.length > 0) log.warn(r, 'some exchange rates could not be fetched; will retry');
    else log.info(r, 'exchange rates fetched');
  }),
  config.FX_CHECK_EVERY_MS,
  failed('fx', 'exchange rate fetch failed'),
);

// Workspaces whose owners asked for deletion and whose waiting period ended (ADR 0034).
const purge = new PeriodicTask(
  watched('purge', async () => {
    const deleted = await platform.lifecycle.purgeDue();
    if (deleted.length > 0) log.info({ deleted }, 'workspaces deleted');
  }),
  config.PURGE_EVERY_MS,
  failed('purge', 'workspace deletion failed'),
);

const measureBacklog = new PeriodicTask(
  watched('backlog', async () => {
    const r = await platform.db.ownerDb
      .selectFrom('ew.outbox')
      .select((eb) => [
        eb.fn.countAll<string>().as('waiting'),
        sql<number | null>`extract(epoch FROM now() - min(occurred_at))::float8`.as('oldest'),
      ])
      .where('published_at', 'is', null)
      .executeTakeFirst();
    backlog.set(Number(r?.waiting ?? 0));
    backlogAge.set(r?.oldest ?? 0);
  }),
  config.BACKLOG_EVERY_MS,
  failed('backlog', 'outbox backlog check failed'),
);

/** Ready while the relay finishes rounds: it runs at least every retry interval even when idle. */
const server =
  config.HEALTH_PORT === undefined
    ? undefined
    : healthServer({
        port: config.HEALTH_PORT,
        host: config.HEALTH_HOST,
        ...(config.METRICS_TOKEN !== undefined ? { metricsToken: config.METRICS_TOKEN } : {}),
        ready: () => health.ready('relay', Math.max(60_000, 3 * config.RELAY_RETRY_EVERY_MS)),
        metrics: health.metrics,
      });

relay.start();
measureBacklog.start();
purge.start();
fx.start();
workflows.start();
schedules.start();
heal.start();
authzFlush.start();
log.info('worker started');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server?.close();
    void Promise.all([
      relay.stop(),
      workflows.stop(),
      schedules.stop(),
      heal.stop(),
      authzFlush.stop(),
      fx.stop(),
      measureBacklog.stop(),
    ]).then(() => platform.close());
  });
}
