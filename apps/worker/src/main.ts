import pino from 'pino';
import { EVENTS_MIGRATIONS, EventBus, EventRegistry, PLATFORM_EVENTS } from '@ew/platform/events';
import { IDENTITY_MIGRATIONS } from '@ew/platform/identity';
import { PLATFORM_MIGRATIONS, TenantDatabase } from '@ew/platform/tenancy';
import { loadConfig } from './config';
import { RelayLoop } from './relay-loop';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL });
const db = TenantDatabase.fromUrls(config.DATABASE_OWNER_URL, config.DATABASE_APP_URL);
await db.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS, ...EVENTS_MIGRATIONS]);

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
log.info('worker started');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void loop.stop().then(() => db.close());
  });
}
