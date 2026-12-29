import pino from 'pino';
import { REDACTED_LOG_PATHS } from '@ew/runtime/http';
import { ownSchemaWork, schemaService } from '@ew/runtime/server';
import { loadConfig } from './config';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, redact: REDACTED_LOG_PATHS });
const work = ownSchemaWork(config.DATABASE_OWNER_URL);
let ready = false;

const server = schemaService({
  work,
  token: config.SCHEMA_TOKEN,
  ready: () => ready,
  log: (level, entry, message) => {
    log[level](entry, message);
  },
}).listen(config.PORT, config.HOST);

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    // Work under way finishes; then the connections close and the process ends.
    server.close(() => void work.close());
  });

await work.ready();
ready = true;
log.info('schema service ready');
