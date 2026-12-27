import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { moduleManifestSchema } from '@ew/shared/contracts';
import {
  modulePermissions,
  CombinedModuleSource,
  MemoryModuleSource,
  generateSigningKey,
  keyIdOf,
  packModule,
  parsePackage,
  publicKeyOf,
  SignedPackageSource,
  signPackage,
  verifyPackage,
  type ModulePackage,
  type SignedPackage,
} from '../../src';

const notes: ModulePackage = {
  manifest: { key: 'notes', name: 'Notes', version: '1.0.0', tier: 'partner', description: 'Notes', publisher: 'Acme' },
  layer: [
    { op: 'define', id: 'object:notes.note', type: 'object', props: { key: 'notes.note', labelSingular: 'Note', labelPlural: 'Notes' } },
    {
      op: 'define',
      id: 'field:notes.note.title',
      type: 'field',
      props: { object: 'notes.note', key: 'title', type: 'text', label: 'Title' },
    },
  ],
};
const noFiles = (): Uint8Array => {
  throw new Error('no files');
};
const publisher = generateSigningKey();
const registry = generateSigningKey();

describe('module packages', () => {
  it('packs a module with a stable digest, and signs and verifies it', () => {
    const a = packModule(notes, noFiles);
    const b = packModule(notes, noFiles);
    expect(a.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(a.digest).toBe(b.digest);
    expect(a.package.format).toBe('ewpkg/1');
    const signed = signPackage(signPackage(a, 'publisher', publisher.privateKey), 'registry', registry.privateKey);
    expect(signed.signatures.map((s) => [s.role, s.keyId])).toEqual([
      ['publisher', publisher.keyId],
      ['registry', registry.keyId],
    ]);
    expect(keyIdOf(publicKeyOf(publisher.privateKey))).toBe(publisher.keyId);
    const v = verifyPackage(signed, { publisher: [publisher.publicKey], registry: [registry.publicKey] }, ['publisher', 'registry']);
    expect(v).toEqual({ ok: true, problems: [], signedBy: { publisher: publisher.keyId, registry: registry.keyId } });
    // Round trip through the file.
    expect(parsePackage(JSON.stringify(signed))).toEqual(signed);
  });

  it('refuses a changed package, a missing signature and an untrusted or wrong key', () => {
    const signed = signPackage(packModule(notes, noFiles), 'publisher', publisher.privateKey);
    const changed: SignedPackage = { ...signed, package: { ...signed.package, layer: signed.package.layer.slice(0, 1) } };
    expect(verifyPackage(changed, { publisher: [publisher.publicKey] }, ['publisher']).problems).toEqual([
      'The package does not match its digest; it was changed after it was signed',
    ]);
    expect(verifyPackage(signed, { publisher: [publisher.publicKey] }, ['publisher', 'registry']).problems).toEqual([
      'No registry signature',
    ]);
    expect(verifyPackage(signed, { publisher: [registry.publicKey] }, ['publisher']).problems[0]).toMatch(/not trusted/);
    const forged: SignedPackage = {
      ...signed,
      signatures: [
        {
          role: 'publisher',
          keyId: publisher.keyId,
          signature: signPackage(signed, 'publisher', registry.privateKey).signatures[0]?.signature ?? '',
        },
      ],
    };
    expect(verifyPackage(forged, { publisher: [publisher.publicKey] }, ['publisher']).problems).toEqual([
      'The publisher signature does not verify',
    ]);
    expect(() => signPackage(changed, 'publisher', publisher.privateKey)).toThrow(/changed after packing/);
  });

  it('carries the WebAssembly the manifest names, checked against its hash; refuses server code', () => {
    const dir = fileURLToPath(new URL('../../../../../modules/fixture-wasm/', import.meta.url));
    const wasm = readFileSync(`${dir}src/plugin.wasm`);
    // A small module naming the fixture's plugin file and its hash.
    const sha = /sha256: '([0-9a-f]{64})'/.exec(readFileSync(`${dir}src/module.ts`, 'utf8'))?.[1] ?? '';
    const withPlugin: ModulePackage = {
      ...notes,
      manifest: {
        ...(notes.manifest as object),
        extensions: {
          file: 'src/plugin.wasm',
          sha256: sha,
          points: [{ id: 'stamp', point: 'record.prepare', export: 'prepare', object: 'notes.note', reads: [] }],
        },
      },
    };
    const pkg = packModule(withPlugin, () => new Uint8Array(wasm));
    expect(Buffer.from(pkg.package.files['src/plugin.wasm'] ?? '', 'base64').equals(wasm)).toBe(true);
    expect(() => packModule(withPlugin, () => new Uint8Array([0, 1, 2]))).toThrow(/does not match the sha256/);
    expect(() => packModule({ ...notes, server: () => ({}) }, noFiles)).toThrow(/server code/);
    const elements = [{ id: 'a', object: 'notes.note', values: { scan: { $file: 'samples/a.pdf' } } }];
    const sample = { op: 'define' as const, id: 'sample:notes.demo', type: 'sample' as const, props: { name: 'Demo', elements } };
    expect(() => packModule({ ...notes, layer: [...notes.layer, sample] }, noFiles)).toThrow(/cannot carry sample files/);
  });

  it('refuses files that are not packages', () => {
    expect(() => parsePackage('not json')).toThrow(/not valid JSON/);
    expect(() => parsePackage(JSON.stringify({ package: {}, digest: 'x', signatures: [] }))).toThrow(/Not a module package/);
  });

  it('a signed-package source offers only what the registry signed, after the platform’s own modules', async () => {
    const approved = signPackage(
      signPackage(packModule(notes, noFiles), 'publisher', publisher.privateKey),
      'registry',
      registry.privateKey,
    );
    const waiting = signPackage(
      packModule({ ...notes, manifest: { ...(notes.manifest as object), version: '1.1.0' } }, noFiles),
      'publisher',
      publisher.privateKey,
    );
    const signed = new SignedPackageSource(
      () => Promise.resolve([approved, waiting]),
      () => [registry.publicKey],
    );
    expect((await signed.available()).map((m) => m.version)).toEqual(['1.0.0']);
    expect((await signed.load('notes', '1.0.0')).layer).toHaveLength(2);
    await expect(signed.load('notes', '1.1.0')).rejects.toThrow(/not available as a signed package/);
    const platform = new MemoryModuleSource([{ ...notes, manifest: { ...(notes.manifest as object), key: 'books', version: '0.1.0' } }]);
    const both = new CombinedModuleSource([platform, signed]);
    expect((await both.available()).map((m) => `${m.key}@${m.version}`)).toEqual(['books@0.1.0', 'notes@1.0.0']);
    expect((await both.load('notes', '1.0.0')).manifest).toMatchObject({ key: 'notes' });
  });
});

describe('module permissions', () => {
  it('names what a module adds, changes elsewhere, runs and listens to', () => {
    const manifest = moduleManifestSchema.parse({
      key: 'notes',
      name: 'Notes',
      version: '1.0.0',
      tier: 'partner',
      description: 'Notes',
      publisher: 'Acme',
      requires: { crm: '^1.0.0' },
      events: { subscribes: ['crm.dealWon@1'] },
    });
    const p = modulePermissions(manifest, [
      { op: 'define', id: 'object:notes.note', type: 'object', props: { key: 'notes.note', labelSingular: 'Note', labelPlural: 'Notes' } },
      {
        op: 'define',
        id: 'field:notes.note.title',
        type: 'field',
        props: { object: 'notes.note', key: 'title', type: 'text', label: 'Title' },
      },
      {
        op: 'define',
        id: 'field:crm.deal.notesCount',
        type: 'field',
        props: { object: 'crm.deal', key: 'notesCount', type: 'integer', label: 'Notes' },
      },
      { op: 'patch', id: 'layout:crm.deal', props: {} },
    ] as never);
    expect(p).toEqual({
      objects: ['notes.note'],
      changes: ['field:crm.deal.notesCount', 'layout:crm.deal'],
      extensions: [],
      requires: ['crm'],
      listens: ['crm.dealWon@1'],
      publishes: [],
    });
  });
});
