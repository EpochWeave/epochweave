import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateSigningKey, parseInterfacePackage, verifyPackage } from '@ew/runtime/module-host';
import { packInterfaceDir, publishInterface } from '../src/interface-commands';

const building = fileURLToPath(new URL('../../../interfaces/building', import.meta.url));

describe('ew-module interface', () => {
  it('builds one script and one stylesheet that load nothing, signs them and uploads the file as it is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-ui-'));
    const key = generateSigningKey();
    writeFileSync(join(dir, 'publisher.key'), key.privateKey);
    const { file } = await packInterfaceDir(building, join(dir, 'publisher.key'), dir);
    const text = readFileSync(file, 'utf8');
    const pkg = parseInterfacePackage(text);
    expect(verifyPackage(pkg, { publisher: [key.publicKey] }, ['publisher']).ok).toBe(true);
    expect(pkg.package.manifest.key).toBe('epochweave.building');
    expect(pkg.package.script).not.toMatch(/^\s*import[\s{'"]/m);
    expect(pkg.package.styles).toMatch(/--ew-primary/);
    expect(pkg.package.styles).not.toMatch(/@import|url\((?!["']?(data:|#))/);

    const sent: string[] = [];
    const accept: typeof fetch = (_url, init) => {
      sent.push(typeof init?.body === 'string' ? init.body : '');
      return Promise.resolve(Response.json({ status: 'waiting' }));
    };
    expect(await publishInterface(file, 'https://registry.test/', 'ewp_x', accept)).toEqual([
      `Published epochweave.building ${pkg.package.manifest.version}: waiting for review.`,
    ]);
    expect(sent).toEqual([text]);
  }, 60_000);
});
