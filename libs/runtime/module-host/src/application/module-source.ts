import type { LayerEntry, ModuleManifest } from '@ew/shared/contracts';
import type { ModuleContext } from './context';

/** What a module package exports (the SDK's defineModule produces this shape). */
export interface ModulePackage {
  readonly manifest: unknown;
  readonly layer: readonly unknown[];
  /** Trusted server services: system and official tiers only. */
  readonly server?: ((ctx: ModuleContext) => unknown) | undefined;
  /** Files of the package by path, for packages held in memory (tests, fetched packages). */
  readonly files?: Readonly<Record<string, Uint8Array>> | undefined;
}

/** A module after the host has validated it. */
export interface LoadedModule {
  readonly manifest: ModuleManifest;
  readonly layer: readonly LayerEntry[];
  readonly server: ((ctx: ModuleContext) => unknown) | undefined;
}

/**
 * Where the host gets modules from: the module registry. During development a directory of module
 * packages (modules/); in production the signed marketplace registry. Nothing else loads module code.
 */
export interface ModuleSource {
  /** Manifests of every version on offer. */
  available(): Promise<ModuleManifest[]>;
  /** Load one version's package. */
  load(key: string, version: string): Promise<ModulePackage>;
  /** A file shipped in a package (e.g. its extension plugin), by its path in the package. */
  readFile(key: string, version: string, file: string): Promise<Uint8Array>;
}
