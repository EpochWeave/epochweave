import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const least = { DATABASE_OWNER_URL: 'postgres://owner:pw@db/ew', SCHEMA_TOKEN: 'a token that is long enough' };

describe('the schema service’s settings', () => {
  it('are private unless told otherwise', () => {
    expect(loadConfig(least)).toMatchObject({ HOST: '127.0.0.1', PORT: 3200 });
  });
  it('need the owner’s login and a token that cannot be guessed', () => {
    expect(() => loadConfig({ ...least, DATABASE_OWNER_URL: undefined })).toThrow(/DATABASE_OWNER_URL/);
    expect(() => loadConfig({ ...least, SCHEMA_TOKEN: 'short' })).toThrow(/SCHEMA_TOKEN/);
  });
});
