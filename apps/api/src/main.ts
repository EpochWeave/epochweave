import { logMailer, smtpMailer } from '@ew/platform/identity';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { REDACTED_LOG_PATHS } from '@ew/runtime/http';
import { loadConfig, oidcProviders } from './config';
import { createApp } from './http/create-app';
import { SecretBox } from '@ew/platform/secrets';
import { connectorOauthApps, createPlatform, fileStorage } from '@ew/runtime/server';
import { FrankfurterProvider } from '@ew/platform/data';
import { assistantCommands, composerCommands } from '@ew/composer/interview';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, redact: REDACTED_LOG_PATHS });
const storage = fileStorage(config);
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
  connectorsDir: fileURLToPath(new URL(config.CONNECTORS_DIR, `file://${process.cwd()}/`)),
  oauthApps: connectorOauthApps(config.CONNECTOR_OAUTH_APPS),
  ...(storage ? { files: storage } : {}),
  // Links in notifications and the address services send people back to after signing in.
  webUrl: config.WEB_URL,
  oidc: { providers: oidcProviders(config.OIDC_PROVIDERS), redirectBase: `${config.WEB_URL.replace(/\/$/, '')}/sign-in/sso` },
  mailer: config.SMTP_URL
    ? smtpMailer(config.SMTP_URL, config.MAIL_FROM)
    : logMailer((line, mail) => {
        // Development only (production refuses to start without SMTP_URL): the link is in the log.
        log.warn({ to: mail.to, body: mail.text }, line);
      }),
  ...(config.REGISTRY_PUBLIC_KEY !== undefined && config.REGISTRY_PUBLIC_KEY.trim() !== ''
    ? { registryPublicKey: config.REGISTRY_PUBLIC_KEY.replace(/\\n/g, '\n') }
    : {}),
  rateProvider: config.FX_FETCH === 'on' ? new FrankfurterProvider(config.FX_PROVIDER_URL) : null,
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
