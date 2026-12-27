/** The on-disk registry loads a built module.mjs when a package has no source, and the source otherwise. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ModuleManifest } from '@ew/shared/contracts';
import { DirectoryModuleSource } from '../../src/infrastructure/directory-source';

const MODULES = fileURLToPath(new URL('../../../../../modules/', import.meta.url));
let calc: Record<string, unknown>;
let manifest: ModuleManifest;
beforeAll(async () => {
  // A real package, read through the registry; the copies below are its data, renamed.
  const repo = new DirectoryModuleSource(MODULES);
  const m = (await repo.available()).find((x) => x.key === 'fixture-calc');
  if (!m) throw new Error('fixture-calc is missing from the module registry');
  manifest = m;
  calc = { ...(await repo.load(m.key, m.version)) };
});

const asJs = (key: string, label: string): string =>
  `export default ${JSON.stringify({ ...calc, manifest: { ...manifest, key, name: label } })};\n`;

function registry(): string {
  const root = mkdtempSync(join(tmpdir(), 'ew-registry-'));
  mkdirSync(join(root, 'built', 'src'), { recursive: true });
  writeFileSync(join(root, 'built', 'src', 'module.mjs'), asJs('built', 'Built only'));
  mkdirSync(join(root, 'both', 'src'), { recursive: true });
  writeFileSync(join(root, 'both', 'src', 'module.mjs'), asJs('both', 'From the stale build'));
  writeFileSync(join(root, 'both', 'src', 'module.ts'), asJs('both', 'From the source'));
  mkdirSync(join(root, 'empty', 'src'), { recursive: true });
  return root;
}

describe('DirectoryModuleSource', () => {
  it('loads a built module without source, prefers the source when both exist, and skips empty folders', async () => {
    const source = new DirectoryModuleSource(registry());
    const names = Object.fromEntries((await source.available()).map((m) => [m.key, m.name]));
    expect(names).toEqual({ both: 'From the source', built: 'Built only' });
    expect(await source.load('built', manifest.version)).toMatchObject({ manifest: { key: 'built', name: 'Built only' } });
  });
});
