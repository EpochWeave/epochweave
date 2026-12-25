import { fileURLToPath } from 'node:url';
import { SecretBox } from '@ew/platform/secrets';
import { createPlatform, type Platform } from '@ew/runtime/server';
import type { AdminConfig } from './config';

/** The same platform the API and worker run, with the registry's signing key (approvals happen here). */
export function adminPlatform(config: AdminConfig): Promise<Platform> {
  return createPlatform({
    ownerUrl: config.DATABASE_OWNER_URL,
    appUrl: config.DATABASE_APP_URL,
    secrets: SecretBox.fromEnv(config.SECRETS_KEYS),
    openFga: {
      apiUrl: config.OPENFGA_URL,
      storeName: config.OPENFGA_STORE,
      ...(config.OPENFGA_TOKEN ? { apiToken: config.OPENFGA_TOKEN } : {}),
    },
    registryDir: fileURLToPath(new URL(config.MODULE_REGISTRY, `file://${process.cwd()}/`)),
    ...(config.REGISTRY_SIGNING_KEY !== undefined && config.REGISTRY_SIGNING_KEY.trim() !== ''
      ? { registrySigningKey: config.REGISTRY_SIGNING_KEY.replace(/\\n/g, '\n') }
      : {}),
    // The console never fetches exchange rates; the worker does.
    rateProvider: null,
  });
}
