import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { FrankfurterProvider } from '@ew/platform/data';
import { SecretBox } from '@ew/platform/secrets';
import { connectorOauthApps } from './connector-apps';
import { fileStorage } from './file-storage';
import type { PlatformParams } from './types';

/** Who makes and changes tables: the schema service (production), or this process with the owner's login. */
export const schemaEnvironment = {
  SCHEMA_URL: z.url().optional(),
  SCHEMA_TOKEN: z.string().min(24).optional(),
  /** Development only. Refused in production: only the schema service signs in as the owner. */
  DATABASE_OWNER_URL: z.url().optional(),
};
type SchemaEnvironment = z.infer<z.ZodObject<typeof schemaEnvironment>> & { readonly NODE_ENV: string };

export function checkSchemaEnvironment(c: SchemaEnvironment): void {
  if (c.NODE_ENV === 'production' && c.DATABASE_OWNER_URL !== undefined)
    throw new Error('DATABASE_OWNER_URL must not be set here in production: only the schema service signs in as the owner of the tables');
  schemaParams(c);
}

export function schemaParams(c: SchemaEnvironment): PlatformParams['schema'] {
  if (c.SCHEMA_URL !== undefined && c.SCHEMA_TOKEN !== undefined) return { url: c.SCHEMA_URL, token: c.SCHEMA_TOKEN };
  if (c.DATABASE_OWNER_URL !== undefined) return { ownerUrl: c.DATABASE_OWNER_URL };
  throw new Error('Set SCHEMA_URL and SCHEMA_TOKEN to use the schema service (in development, DATABASE_OWNER_URL instead)');
}

/** The settings every process that runs the platform for customers (the API, the worker) reads from the environment. */
export const platformEnvironment = {
  /** For work that spans workspaces. In production ew_system (or ew_console), which cannot read records or change tables. */
  DATABASE_SYSTEM_URL: z.url(),
  DATABASE_APP_URL: z.url(),
  ...schemaEnvironment,
  OPENFGA_URL: z.url(),
  /** One OpenFGA store holds every workspace of this deployment. */
  OPENFGA_STORE: z.string().min(1).max(64).default('epochweave'),
  OPENFGA_TOKEN: z.string().min(1).optional(),
  /** Keys that seal secrets at rest: "keyId:base64(32 bytes),..."; the first seals. Needed for webhooks. */
  SECRETS_KEYS: z.string().min(1).optional(),
  /** Fetch published exchange rates daily (ADR 0026). "off": workspaces type their rates. */
  FX_FETCH: z.enum(['on', 'off']).default('on'),
  /** Where rates come from: the public Frankfurter API, or a self-hosted copy. */
  FX_PROVIDER_URL: z.url().default('https://api.frankfurter.dev'),
  /** Development only: connections may reach private addresses and plain http. Refused in production. */
  ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).default('false'),
  NODE_ENV: z.string().default('development'),
  /** Directory of the development module registry (packages in production). */
  MODULE_REGISTRY: z.string().min(1),
  /** Platform connectors: a folder of connector JSON files (ADR 0038). */
  CONNECTORS_DIR: z.string().min(1).default('connectors'),
  /** The platform's OAuth apps for connectors, JSON: {"<connector>":{"clientId":"…","clientSecret":"…"}}. */
  CONNECTOR_OAUTH_APPS: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Where the web app is served; links in emails and notifications, and sign-on returns, point here. */
  WEB_URL: z.url().default('http://localhost:5173'),
  /** S3-compatible storage for files (ADR 0046), such as https://<account>.r2.cloudflarestorage.com. Unset: no files. */
  FILES_ENDPOINT: z.url().optional(),
  FILES_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
    .optional(),
  FILES_REGION: z.string().min(1).default('auto'),
  FILES_ACCESS_KEY_ID: z.string().min(1).optional(),
  FILES_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /**
   * The registry's Ed25519 public key (PEM; newlines may be written as \n), to install marketplace
   * versions. The private key lives only with the operator console's API (ADR 0031).
   */
  REGISTRY_PUBLIC_KEY: z.string().optional(),
};

type PlatformEnvironment = z.infer<z.ZodObject<typeof platformEnvironment>>;

/** Refuses settings that are fine on a laptop and unsafe on the internet. */
export function checkPlatformEnvironment(c: PlatformEnvironment): void {
  checkSchemaEnvironment(c);
  if (c.NODE_ENV !== 'production') return;
  if (c.ALLOW_PRIVATE_NETWORKS === 'true') throw new Error('ALLOW_PRIVATE_NETWORKS must not be set in production');
  if (c.SECRETS_KEYS === undefined) throw new Error('SECRETS_KEYS is needed in production: connection secrets are sealed with it');
  for (const url of [c.DATABASE_SYSTEM_URL, c.DATABASE_APP_URL])
    if (new URL(url).password === '') throw new Error('Database URLs need a password in production');
}

/** What `createPlatform` takes, from those settings. Folders are relative to where the process runs. */
export function platformParams(c: PlatformEnvironment): PlatformParams {
  const files = fileStorage(c);
  const folder = (path: string): string => fileURLToPath(new URL(path, `file://${process.cwd()}/`));
  return {
    systemUrl: c.DATABASE_SYSTEM_URL,
    schema: schemaParams(c),
    appUrl: c.DATABASE_APP_URL,
    ...(c.SECRETS_KEYS ? { secrets: SecretBox.fromEnv(c.SECRETS_KEYS) } : {}),
    ...(c.ALLOW_PRIVATE_NETWORKS === 'true' ? { allowPrivateNetworks: true } : {}),
    openFga: {
      apiUrl: c.OPENFGA_URL,
      storeName: c.OPENFGA_STORE,
      ...(c.OPENFGA_TOKEN ? { apiToken: c.OPENFGA_TOKEN } : {}),
    },
    registryDir: folder(c.MODULE_REGISTRY),
    connectorsDir: folder(c.CONNECTORS_DIR),
    oauthApps: connectorOauthApps(c.CONNECTOR_OAUTH_APPS),
    ...(files ? { files } : {}),
    webUrl: c.WEB_URL,
    ...(c.REGISTRY_PUBLIC_KEY !== undefined && c.REGISTRY_PUBLIC_KEY.trim() !== ''
      ? { registryPublicKey: c.REGISTRY_PUBLIC_KEY.replace(/\\n/g, '\n') }
      : {}),
    rateProvider: c.FX_FETCH === 'on' ? new FrankfurterProvider(c.FX_PROVIDER_URL) : null,
  };
}
