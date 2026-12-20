import { layerOf, type Layer } from '@ew/shared/contracts';
import type { ModuleLayers, PlannedModule } from '@ew/platform/change-pipeline';
import { planInstall } from '../domain/install-plan';
import { validateModule } from '../domain/validate-module';
import type { ModuleSource } from '../application/module-source';

/** The change pipeline's view of the module registry: plans, validated layers, dependents. */
export function registryModuleLayers(source: ModuleSource): ModuleLayers {
  const cache = new Map<string, Layer>();
  return {
    async plan(requested): Promise<PlannedModule[]> {
      return planInstall(requested, await source.available()).modules.map((m) => ({ key: m.key, version: m.version }));
    },
    async layer(m): Promise<Layer> {
      const id = `${m.key}@${m.version}`;
      const hit = cache.get(id);
      if (hit) return hit;
      const pkg = await source.load(m.key, m.version);
      const { manifest, layer } = validateModule({ manifest: pkg.manifest, layer: pkg.layer, hasServer: pkg.server !== undefined });
      const out = layerOf(manifest, layer);
      cache.set(id, out);
      return out;
    },
    async requiredBy(key, planned): Promise<string[]> {
      const manifests = await source.available();
      return planned
        .filter((p) => manifests.some((m) => m.key === p.key && m.version === p.version && Object.keys(m.requires).includes(key)))
        .map((p) => p.key);
    },
  };
}
