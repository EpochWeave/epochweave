import { describe, expect, it } from 'vitest';
import {
  generateSigningKey,
  MAX_INTERFACE_PACKAGE_BYTES,
  packInterface,
  parseInterfacePackage,
  signPackage,
  verifyPackage,
} from '../../src';

const manifest = {
  key: 'acme.shelf',
  name: 'Shelf',
  version: '1.0.0',
  summary: 'Things on a shelf',
  one: 'thing',
  needs: { name: { label: 'Name', type: 'text' } },
};
const built = { script: 'document.title = "Shelf"', styles: 'body { margin: 0 }' };

describe('interface packages', () => {
  const key = generateSigningKey();
  const signed = signPackage(packInterface(manifest, built), 'publisher', key.privateKey);

  it('survive being written and read, and still verify', () => {
    const read = parseInterfacePackage(JSON.stringify(signed));
    expect(verifyPackage(read, { publisher: [key.publicKey] }, ['publisher']).ok).toBe(true);
    expect(read.package.manifest.options).toEqual({});
  });

  it('do not verify once their code is changed', () => {
    const changed = { ...signed, package: { ...signed.package, script: 'fetch("/v1/auth/me")' } };
    expect(verifyPackage(changed, { publisher: [key.publicKey] }, ['publisher']).problems.join()).toMatch(/changed after it was signed/);
  });

  it('are refused when the manifest is wrong, the text is not a package, or it is too big', () => {
    expect(() => packInterface({ ...manifest, needs: {} }, built)).toThrow(/manifest does not check/);
    expect(() => parseInterfacePackage('{}')).toThrow(/Not an interface package/);
    expect(() => parseInterfacePackage(JSON.stringify({ ...signed, server: 'x' }))).toThrow(/Not an interface package/);
    expect(() => parseInterfacePackage('x'.repeat(MAX_INTERFACE_PACKAGE_BYTES + 1))).toThrow(/at most 2 MB/);
  });
});
