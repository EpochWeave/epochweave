import pino from 'pino';
import { REDACTED_LOG_PATHS } from '@ew/runtime/http';
import { loadConfig } from './config';
import { createApp } from './http/create-app';
import { adminPlatform } from './platform';
import { logMailer, smtpMailer } from '@ew/runtime/server';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, redact: REDACTED_LOG_PATHS });
const platform = await adminPlatform(
  config,
  config.SMTP_URL
    ? smtpMailer(config.SMTP_URL, config.MAIL_FROM)
    : logMailer((line, mail) => {
        // Development only (production refuses to start without SMTP_URL).
        log.warn({ to: mail.to, body: mail.text }, line);
      }),
);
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
