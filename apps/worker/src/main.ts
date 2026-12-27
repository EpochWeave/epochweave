import 'reflect-metadata';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { SecretBox } from '@ew/platform/secrets';
import { FrankfurterProvider } from '@ew/platform/data';
import { REDACTED_LOG_PATHS } from '@ew/runtime/http';
import { connectorOauthApps, createPlatform, fileStorage } from '@ew/runtime/server';
import { loadConfig } from './config';
import { createWorker } from './nest/create-worker';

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
  webUrl: config.WEB_URL,
  ...(config.REGISTRY_PUBLIC_KEY !== undefined && config.REGISTRY_PUBLIC_KEY.trim() !== ''
    ? { registryPublicKey: config.REGISTRY_PUBLIC_KEY.replace(/\\n/g, '\n') }
    : {}),
  rateProvider: config.FX_FETCH === 'on' ? new FrankfurterProvider(config.FX_PROVIDER_URL) : null,
});

const app = await createWorker({ platform, config, log });
// On SIGTERM or SIGINT, jobs finish the run in progress, then the pools close.
app.enableShutdownHooks(['SIGTERM', 'SIGINT']);
log.info('worker started');
