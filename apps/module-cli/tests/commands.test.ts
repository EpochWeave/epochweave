import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateSigningKey, parsePackage, signPackage } from '@ew/runtime/module-host';
import { keygen, pack, publish, signFile, verifyFile } from '../src/commands';

const fixture = fileURLToPath(new URL('../../../modules/fixture-wasm/', import.meta.url));

describe('ew-module', () => {
  it('makes keys, packs a module with its WebAssembly, signs and verifies it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-module-'));
    const lines = keygen(join(dir, 'keys'));
    expect(lines[2]).toMatch(/^Key id: {6}[0-9a-f]{16}$/);
    expect(() => keygen(join(dir, 'keys'))).toThrow(/exists already/);
    const packed = await pack(fixture, join(dir, 'out'));
    expect(packed.file).toBe(join(dir, 'out', 'fixture-wasm-1.0.0.ewpkg'));
    expect(packed.lines[0]).toMatch(/^Packed fixture-wasm 1\.0\.0: \d+ components, src\/plugin\.wasm$/);
    // Not signed yet: the publisher key does not verify it.
    expect(verifyFile(packed.file, { publisher: join(dir, 'keys', 'publisher.pub') }).ok).toBe(false);
    signFile(packed.file, join(dir, 'keys', 'publisher.key'));
    expect(verifyFile(packed.file, { publisher: join(dir, 'keys', 'publisher.pub') })).toMatchObject({ ok: true });

    // A changed package no longer verifies.
    const pkg = parsePackage(readFileSync(packed.file, 'utf8'));
    const tampered = join(dir, 'out', 'tampered.ewpkg');
    writeFileSync(tampered, JSON.stringify({ ...pkg, package: { ...pkg.package, layer: pkg.package.layer.slice(1) } }));
    const v = verifyFile(tampered, { publisher: join(dir, 'keys', 'publisher.pub') });
    expect(v.ok).toBe(false);
    expect(v.lines.join('\n')).toContain('changed after it was signed');
  });

  it('publishes a signed package and shows the registry’s reasons when it refuses', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-module-'));
    const { file } = await pack(fixture, dir);
    await expect(publish(file, 'https://registry.test', 'tok')).rejects.toThrow(/Sign the package first/);
    const k = generateSigningKey();
    writeFileSync(file, JSON.stringify(signPackage(parsePackage(readFileSync(file, 'utf8')), 'publisher', k.privateKey)));
    const seen: { url: string; auth: string | null }[] = [];
    const ok = ((url: string, init: { headers: Record<string, string | undefined> }) => {
      seen.push({ url, auth: init.headers['authorization'] ?? null });
      return Promise.resolve(new Response(JSON.stringify({ status: 'waiting' }), { status: 201 }));
    }) as unknown as typeof fetch;
    expect(await publish(file, 'https://registry.test/', 'tok', ok)).toEqual(['Published fixture-wasm 1.0.0: waiting for review']);
    expect(seen).toEqual([{ url: 'https://registry.test/v1/registry/packages', auth: 'Bearer tok' }]);
    const refuse = (() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'VALIDATION_FAILED',
            message: 'The package did not pass the checks',
            details: { problems: ['Version 0.1.0 exists already'] },
          }),
          { status: 422 },
        ),
      )) as unknown as typeof fetch;
    await expect(publish(file, 'https://registry.test', 'tok', refuse)).rejects.toThrow(
      /did not pass the checks\n {2}- Version 0\.1\.0 exists already/,
    );
  });
});
