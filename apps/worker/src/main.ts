import pino from 'pino';
import { AccessControl, AUTHZ_MIGRATIONS, OpenFgaStore } from '@ew/platform/authz';
import { EVENTS_MIGRATIONS, EventBus, EventRegistry, PLATFORM_EVENTS } from '@ew/platform/events';
import { IDENTITY_MIGRATIONS } from '@ew/platform/identity';
import { PLATFORM_MIGRATIONS, TenantDatabase } from '@ew/platform/tenancy';
import { loadConfig } from './config';
import { PeriodicTask } from './periodic-task';
import { RelayLoop } from './relay-loop';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL });
const db = TenantDatabase.fromUrls(config.DATABASE_OWNER_URL, config.DATABASE_APP_URL);
await db.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS, ...EVENTS_MIGRATIONS, ...AUTHZ_MIGRATIONS]);
const access = new AccessControl(
  db,
  await OpenFgaStore.connect({
    apiUrl: config.OPENFGA_URL,
    storeName: config.OPENFGA_STORE,
    ...(config.OPENFGA_TOKEN ? { apiToken: config.OPENFGA_TOKEN } : {}),
  }),
);
const authzFlush = new PeriodicTask(
  async () => {
    const r = await access.flush();
    if (r.error) log.warn(r, 'permission changes not applied yet; will retry');
    else if (r.applied > 0) log.info(r, 'permission changes applied');
  },
  config.AUTHZ_FLUSH_EVERY_MS,
  (e) => {
    log.error({ err: e }, 'permission flush failed');
  },
);

// Handlers come from installed modules and workflows (WP-14); the platform itself subscribes none yet.
const bus = new EventBus(db, new EventRegistry().register(...PLATFORM_EVENTS));
const loop = new RelayLoop(bus, {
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
loop.start();
authzFlush.start();
log.info('worker started');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void Promise.all([loop.stop(), authzFlush.stop()]).then(() => db.close());
  });
}
