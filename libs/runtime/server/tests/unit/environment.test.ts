import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkPlatformEnvironment, platformEnvironment, platformParams } from '../../src';

const schema = z.object(platformEnvironment);
const key = `k1:${Buffer.alloc(32, 1).toString('base64')}`;
const least = {
  DATABASE_OWNER_URL: 'postgres://owner:pw@db/ew',
  DATABASE_APP_URL: 'postgres://app:pw@db/ew',
  OPENFGA_URL: 'http://openfga:8080',
  MODULE_REGISTRY: 'modules',
};
const production = { ...least, NODE_ENV: 'production', SECRETS_KEYS: key };

describe('platform settings', () => {
  it('fill in what is not set', () => {
    const params = platformParams(schema.parse(least));
    expect(params.registryDir).toBe(`${process.cwd()}/modules`);
    expect(params.connectorsDir).toBe(`${process.cwd()}/connectors`);
    expect(params.openFga).toEqual({ apiUrl: 'http://openfga:8080', storeName: 'epochweave' });
    expect(params.rateProvider).not.toBeNull();
    for (const unset of ['secrets', 'files', 'allowPrivateNetworks', 'registryPublicKey']) expect(params).not.toHaveProperty(unset);
  });

  it('pass on what is set', () => {
    const params = platformParams(
      schema.parse({ ...least, SECRETS_KEYS: key, FX_FETCH: 'off', REGISTRY_PUBLIC_KEY: 'a\\nb', OPENFGA_TOKEN: 't' }),
    );
    expect(params.secrets).toBeDefined();
    expect(params.rateProvider).toBeNull();
    expect(params.registryPublicKey).toBe('a\nb');
    expect(params.openFga).toMatchObject({ apiToken: 't' });
  });

  it('refuse what is unsafe in production, and only there', () => {
    const check = (env: Record<string, string>) => () => {
      checkPlatformEnvironment(schema.parse(env));
    };
    expect(check(production)).not.toThrow();
    expect(check({ ...least, ALLOW_PRIVATE_NETWORKS: 'true' })).not.toThrow();
    expect(check({ ...production, ALLOW_PRIVATE_NETWORKS: 'true' })).toThrow(/ALLOW_PRIVATE_NETWORKS/);
    expect(check({ ...least, NODE_ENV: 'production' })).toThrow(/SECRETS_KEYS/);
    expect(check({ ...production, DATABASE_APP_URL: 'postgres://app@db/ew' })).toThrow(/password/);
  });
});
