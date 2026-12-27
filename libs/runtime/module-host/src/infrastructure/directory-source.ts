import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { moduleManifestSchema, type ModuleManifest } from '@ew/shared/contracts';
import type { ModulePackage, ModuleSource } from '../application/module-source';

function isPackage(value: unknown): value is ModulePackage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'manifest' in value &&
    'layer' in value &&
    Array.isArray((value as { layer: unknown }).layer)
  );
}

/**
 * The module registry on disk: a directory holding one package per module
 * (`<root>/<module>/src/module.ts`, default export from defineModule). Packages are loaded at
 * runtime by path, never imported at build time. Without its source, a package's built
 * `src/module.mjs` (tools/build/modules.mjs) is loaded: production images build every module and
 * drop the TypeScript, so servers run plain JavaScript and a stale build never hides source edits.
 */
export class DirectoryModuleSource implements ModuleSource {
  private cache: Map<string, ModulePackage> | undefined;
  private readonly dirs = new Map<string, string>();

  constructor(private readonly root: string) {}

  private async scan(): Promise<Map<string, ModulePackage>> {
    if (this.cache) return this.cache;
    const found = new Map<string, ModulePackage>();
    for (const dir of (await readdir(this.root)).sort()) {
      const entry = await firstFile([join(this.root, dir, 'src', 'module.ts'), join(this.root, dir, 'src', 'module.mjs')]);
      if (entry === undefined) continue;
      const mod: unknown = await import(/* @vite-ignore */ pathToFileURL(entry).href);
      const pkg = typeof mod === 'object' && mod !== null && 'default' in mod ? mod.default : undefined;
      if (!isPackage(pkg)) throw new Error(`${entry} must default-export a module (defineModule)`);
      const manifest = moduleManifestSchema.parse(pkg.manifest);
      found.set(`${manifest.key}@${manifest.version}`, pkg);
      this.dirs.set(`${manifest.key}@${manifest.version}`, join(this.root, dir));
    }
    this.cache = found;
    return found;
  }

  async available(): Promise<ModuleManifest[]> {
    return [...(await this.scan()).values()].map((p) => moduleManifestSchema.parse(p.manifest));
  }

  async load(key: string, version: string): Promise<ModulePackage> {
    const pkg = (await this.scan()).get(`${key}@${version}`);
    if (!pkg) throw new Error(`Module ${key}@${version} is not in ${this.root}`);
    return pkg;
  }

  async readFile(key: string, version: string, file: string): Promise<Uint8Array> {
    await this.scan();
    const dir = this.dirs.get(`${key}@${version}`);
    if (!dir) throw new Error(`Module ${key}@${version} is not in ${this.root}`);
    const path = resolve(dir, file);
    // Package files stay inside the package.
    if (relative(dir, path).startsWith('..') || isAbsolute(relative(dir, path))) throw new Error(`${file} is outside the module package`);
    return new Uint8Array(await readFile(path));
  }
}

async function firstFile(paths: readonly string[]): Promise<string | undefined> {
  for (const path of paths) {
    try {
      if ((await stat(path)).isFile()) return path;
    } catch {
      // not there: try the next
    }
  }
  return undefined;
}

/** A registry held in memory: for tests of the host itself, and for packages fetched elsewhere. */
export class MemoryModuleSource implements ModuleSource {
  constructor(private readonly packages: readonly ModulePackage[]) {}

  available(): Promise<ModuleManifest[]> {
    return Promise.resolve(this.packages.map((p) => moduleManifestSchema.parse(p.manifest)));
  }

  load(key: string, version: string): Promise<ModulePackage> {
    const pkg = this.packages.find((p) => {
      const m = moduleManifestSchema.parse(p.manifest);
      return m.key === key && m.version === version;
    });
    return pkg ? Promise.resolve(pkg) : Promise.reject(new Error(`Module ${key}@${version} is not available`));
  }

  async readFile(key: string, version: string, file: string): Promise<Uint8Array> {
    const bytes = (await this.load(key, version)).files?.[file];
    if (!bytes) throw new Error(`Module ${key}@${version} has no file ${file}`);
    return bytes;
  }
}
