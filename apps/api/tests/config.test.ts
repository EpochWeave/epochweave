import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const production = {
  NODE_ENV: 'production',
  DATABASE_SYSTEM_URL: 'postgres://system:pw@db/ew',
  SCHEMA_URL: 'http://schema:3200',
  SCHEMA_TOKEN: 'a token of the schema service',
  DATABASE_APP_URL: 'postgres://app:pw@db/ew',
  OPENFGA_URL: 'http://fga:8080',
  MODULE_REGISTRY: './modules',
  SMTP_URL: 'smtps://mail.example:465',
  SECRETS_KEYS: 'k1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  WEB_URL: 'https://app.example',
  FILES_ENDPOINT: 'https://storage.example',
  FILES_BUCKET: 'files',
  FILES_ACCESS_KEY_ID: 'id',
  FILES_SECRET_ACCESS_KEY: 'secret',
};

describe('production configuration', () => {
  it('starts with safe settings', () => {
    expect(loadConfig(production).COOKIE_SECURE).toBe('true');
  });

  it.each([
    [{ COOKIE_SECURE: 'false' }, /COOKIE_SECURE/],
    [{ SECRETS_KEYS: undefined }, /SECRETS_KEYS/],
    [{ SMTP_URL: undefined }, /SMTP_URL/],
    [{ WEB_URL: 'http://app.example' }, /WEB_URL must be https/],
    [{ FILES_BUCKET: undefined }, /File storage needs/],
    [
      { FILES_ENDPOINT: undefined, FILES_BUCKET: undefined, FILES_ACCESS_KEY_ID: undefined, FILES_SECRET_ACCESS_KEY: undefined },
      /FILES_ENDPOINT/,
    ],
    [{ RATE_LIMIT_STORE: 'memory' }, /RATE_LIMIT_STORE/],
    [{ DATABASE_OWNER_URL: 'postgres://owner:pw@db/ew' }, /only the schema service/],
    [{ DATABASE_APP_URL: 'postgres://app@db/ew' }, /need a password/],
    [{ ALLOW_PRIVATE_NETWORKS: 'true' }, /ALLOW_PRIVATE_NETWORKS/],
  ])('refuses to start with %o', (change, message) => {
    expect(() => loadConfig({ ...production, ...change })).toThrow(message);
  });

  it('treats an empty metrics token as unset and refuses a short one', () => {
    expect(loadConfig({ ...production, METRICS_TOKEN: '' }).METRICS_TOKEN).toBeUndefined();
    expect(() => loadConfig({ ...production, METRICS_TOKEN: 'short' })).toThrow(/METRICS_TOKEN/);
  });

  it('allows development settings outside production', () => {
    expect(() =>
      loadConfig({ ...production, NODE_ENV: 'development', COOKIE_SECURE: 'false', WEB_URL: 'http://localhost:5173' }),
    ).not.toThrow();
  });
});
