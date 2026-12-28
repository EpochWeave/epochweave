import { logMailer, smtpMailer } from '@ew/platform/identity';
import pino from 'pino';
import { REDACTED_LOG_PATHS } from '@ew/runtime/http';
import { loadConfig, oidcProviders } from './config';
import { createApp } from './http/create-app';
import { createPlatform, platformParams } from '@ew/runtime/server';
import { assistantCommands, composerCommands } from '@ew/composer/interview';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, redact: REDACTED_LOG_PATHS });
const platform = await createPlatform({
  ...platformParams(config),
  oidc: { providers: oidcProviders(config.OIDC_PROVIDERS), redirectBase: `${config.WEB_URL.replace(/\/$/, '')}/sign-in/sso` },
  mailer: config.SMTP_URL
    ? smtpMailer(config.SMTP_URL, config.MAIL_FROM)
    : logMailer((line, mail) => {
        // Development only (production refuses to start without SMTP_URL): the link is in the log.
        log.warn({ to: mail.to, body: mail.text }, line);
      }),
  // The AI composer's commands (ADR 0016) and the assistant (ADR 0037).
  commands: (services) => [...composerCommands(services), ...assistantCommands({ ...services, threads: services.assistantThreads })],
});
const app = await createApp(
  platform,
  config,
  (e) => {
    log.error({ err: e }, 'unhandled error');
  },
  config.ACCESS_LOG === 'on'
    ? {
        access: (entry) => {
          log.info(entry, 'request');
        },
      }
    : {},
);
await app.listen(config.PORT, config.HOST);
log.info({ port: config.PORT }, 'api listening');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void app.close().then(() => platform.close());
  });
}
