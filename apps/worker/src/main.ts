import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { SecretBox } from '@ew/platform/secrets';
import { createPlatform } from '@ew/runtime/server';
import { loadConfig } from './config';
import { PeriodicTask } from './periodic-task';
import { RelayLoop } from './relay-loop';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL });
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
});

// Events: record changes reach their handlers, which start workflows.
const relay = new RelayLoop(platform.events, {
  idleMs: config.RELAY_IDLE_MS,
  retryEveryMs: config.RELAY_RETRY_EVERY_MS,
  batch: config.RELAY_BATCH,
  onRound: (r) => {
    if (r.published + r.handled + r.failed > 0) log.info(r, 'relay round');
  },
  onError: (e) => {
    log.error({ err: e }, 'relay round failed');
  },
});

// Workflows: new, woken and due runs.
const workflows = new PeriodicTask(
  async () => {
    const r = await platform.workflows.tick();
    if (r.ran > 0) log.debug(r, 'workflow runs');
  },
  config.WORKFLOW_TICK_MS,
  (e) => {
    log.error({ err: e }, 'workflow tick failed');
  },
);

// Schedules: start the runs that are due; and heal triggers that missed a metadata change.
const schedules = new PeriodicTask(
  async () => {
    const fired = await platform.triggers.fire();
    if (fired > 0) log.info({ fired }, 'schedules fired');
  },
  config.SCHEDULE_TICK_MS,
  (e) => {
    log.error({ err: e }, 'schedule tick failed');
  },
);
const heal = new PeriodicTask(
  async () => {
    const healed = await platform.triggers.heal();
    if (healed > 0) log.warn({ healed }, 'workflow triggers re-synced');
  },
  config.TRIGGER_HEAL_MS,
  (e) => {
    log.error({ err: e }, 'trigger heal failed');
  },
);

// Permissions: changes the API could not apply to OpenFGA at once.
const authzFlush = new PeriodicTask(
  async () => {
    const r = await platform.access.flush();
    if (r.error) log.warn(r, 'permission changes not applied yet; will retry');
    else if (r.applied > 0) log.info(r, 'permission changes applied');
  },
  config.AUTHZ_FLUSH_EVERY_MS,
  (e) => {
    log.error({ err: e }, 'permission flush failed');
  },
);

relay.start();
workflows.start();
schedules.start();
heal.start();
authzFlush.start();
log.info('worker started');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void Promise.all([relay.stop(), workflows.stop(), schedules.stop(), heal.stop(), authzFlush.stop()]).then(() => platform.close());
  });
}
