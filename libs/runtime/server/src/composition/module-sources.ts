import { moduleEventType, type ModuleEventContract } from '@ew/shared/contracts';
import type { ModuleLayers } from '@ew/platform/change-pipeline';
import type { TenantDatabase } from '@ew/platform/tenancy';
import {
  CombinedModuleSource,
  DirectoryModuleSource,
  registryModuleLayers,
  SignedPackageSource,
  verifyPackage,
  type SignedPackage,
} from '@ew/runtime/module-host';
import type { Engine } from '@ew/kernel';
import type { Clock } from '@ew/shared/utils';
import { ModuleRegistry } from '@ew/runtime/registry';

export interface ModuleSources {
  readonly marketplace: ModuleRegistry;
  readonly source: CombinedModuleSource;
  readonly modules: ModuleLayers;
  /** Every event any available module publishes. */
  readonly moduleEvents: ModuleEventContract[];
}

/**
 * Where installable modules come from: the platform's own modules first (this repository, built
 * with the platform), then the marketplace's packages that the registry signed (ADR 0030).
 */
export async function moduleSources(p: {
  db: TenantDatabase;
  clock: Clock;
  engine: Engine;
  registryDir: string;
  signingKey?: string;
  publicKey?: string;
}): Promise<ModuleSources> {
  const platformModules = new DirectoryModuleSource(p.registryDir);
  const marketplace = new ModuleRegistry({
    db: p.db,
    clock: p.clock,
    engine: p.engine,
    platform: platformModules,
    ...(p.signingKey !== undefined ? { signingKey: p.signingKey } : {}),
    ...(p.publicKey !== undefined ? { publicKey: p.publicKey } : {}),
  });
  const registryKey = marketplace.publicKey() ?? p.publicKey;
  // Signed packages, read and verified at most every few seconds, and at once after a review.
  let signedCache: { at: number; packages: SignedPackage[] } | undefined;
  const verified = new Map<string, boolean>();
  const signedPackages = async (): Promise<SignedPackage[]> => {
    if (signedCache && Date.now() - signedCache.at < 5000) return signedCache.packages;
    const all = registryKey === undefined ? [] : await marketplace.signedPackages();
    const packages = all.filter((p) => {
      let ok = verified.get(p.digest);
      if (ok === undefined) verified.set(p.digest, (ok = verifyPackage(p, { registry: [registryKey ?? ''] }, ['registry']).ok));
      return ok;
    });
    signedCache = { at: Date.now(), packages };
    return packages;
  };
  marketplace.onReviewed(() => {
    signedCache = undefined;
  });
  const source = new CombinedModuleSource([
    platformModules,
    new SignedPackageSource(signedPackages, () => (registryKey === undefined ? [] : [registryKey])),
  ]);
  const modules: ModuleLayers = registryModuleLayers(source, (key, version) => marketplace.withdrawn(key, version));
  // Every event any registry module declares. A type and version means one thing: two modules
  // (or two versions of one) declaring it differently is a broken registry.
  const moduleEvents: ModuleEventContract[] = [];
  for (const m of await source.available()) {
    for (const e of m.events.publishes) {
      const type = moduleEventType(m.key, e.name);
      const same = moduleEvents.find((x) => x.type === type && x.version === e.version);
      if (same && JSON.stringify(same.payload) !== JSON.stringify(e.payload))
        throw new Error(`Module event ${type}@${String(e.version)} is declared with different payloads`);
      if (!same) moduleEvents.push({ ...e, module: m.key, type });
    }
  }
  return { marketplace, source, modules, moduleEvents };
}
