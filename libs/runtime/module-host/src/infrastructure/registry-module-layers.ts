import { layerOf, moduleEventType, type Layer, type ModuleEventContract } from '@ew/shared/contracts';
import type { ModuleLayers, PlannedModule } from '@ew/platform/change-pipeline';
import { planInstall } from '../domain/install-plan';
import { validateModule } from '../domain/validate-module';
import type { ModuleSource } from '../application/module-source';

/**
 * The change pipeline's view of the module registry: plans, validated layers, dependents, and which
 * versions were withdrawn from the marketplace (refused for new installs and upgrades).
 */
export function registryModuleLayers(
  source: ModuleSource,
  withdrawn?: (key: string, version: string) => Promise<string | undefined>,
): ModuleLayers {
  const cache = new Map<string, Layer>();
  return {
    ...(withdrawn !== undefined ? { withdrawn } : {}),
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
    async events(planned) {
      const manifests = await source.available();
      const publishes: ModuleEventContract[] = [];
      const subscribes: { module: string; event: string }[] = [];
      for (const p of planned) {
        const m = manifests.find((x) => x.key === p.key && x.version === p.version);
        if (!m) continue;
        for (const e of m.events.publishes) publishes.push({ ...e, module: m.key, type: moduleEventType(m.key, e.name) });
        for (const event of m.events.subscribes) subscribes.push({ module: m.key, event });
      }
      return { publishes, subscribes };
    },
    async requiredBy(key, planned): Promise<string[]> {
      const manifests = await source.available();
      return planned
        .filter((p) => manifests.some((m) => m.key === p.key && m.version === p.version && Object.keys(m.requires).includes(key)))
        .map((p) => p.key);
    },
  };
}
