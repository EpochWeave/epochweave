import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { loadConfig } from './config';
import { createApp } from './http/create-app';
import { SecretBox } from '@ew/platform/secrets';
import { createPlatform } from '@ew/runtime/server';
import { FrankfurterProvider } from '@ew/platform/data';
import { composerCommands } from '@ew/composer/interview';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, redact: ['req.headers.authorization', 'password', 'token'] });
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
  rateProvider: config.FX_FETCH === 'on' ? new FrankfurterProvider(config.FX_PROVIDER_URL) : null,
  // The AI composer's commands (ADR 0016).
  commands: (services) => composerCommands(services),
});
const app = await createApp(platform, config, (e) => {
  log.error({ err: e }, 'unhandled error');
});
await app.listen(config.PORT, config.HOST);
log.info({ port: config.PORT }, 'api listening');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void app.close().then(() => platform.close());
  });
}
