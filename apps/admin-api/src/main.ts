import pino from 'pino';
import { loadConfig } from './config';
import { createApp } from './http/create-app';
import { adminPlatform } from './platform';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, redact: ['req.headers.cookie', 'password', 'code', 'token', 'challenge'] });
const platform = await adminPlatform(config);
const app = await createApp(platform, config, (e) => {
  log.error({ err: e }, 'unhandled error');
});
await app.listen(config.PORT, config.HOST);
log.info({ port: config.PORT, host: config.HOST }, 'operator console api listening');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void app.close().then(() => platform.close());
  });
}
