import { z } from 'zod';
import { moduleKeySchema, semverSchema } from './change-set';
import { layerEntrySchema, type Layer, type LayerEntry } from './metadata';

/**
 * Module tiers. Every module uses the same packaging and install path; only trust differs.
 * - system:   always installed, cannot be removed (core objects). Signed by us.
 * - official: first-party marketplace modules (ledger, payroll, ...). Signed and reviewed, so trusted
 *             TypeScript server code is allowed.
 * - partner:  third-party and community modules. Metadata, calculation models and flows only, plus Wasm at
 *             released extension points. No server code.
 */
export const MODULE_TIERS = ['system', 'official', 'partner'] as const;
export type ModuleTier = (typeof MODULE_TIERS)[number];

export const moduleManifestSchema = z.object({
  key: moduleKeySchema,
  name: z.string().min(1).max(120),
  version: semverSchema,
  tier: z.enum(MODULE_TIERS),
  description: z.string().max(2000),
  publisher: z.string().min(1).max(120),
  /** Other modules this one needs, with semver ranges ("^1.0.0"). */
  requires: z.record(moduleKeySchema, z.string().min(1)).default({}),
  /** Contracts it provides to others (e.g. "ledger.posting@1"). */
  provides: z.array(z.string().regex(/^[a-z][a-z0-9.-]*@\d+$/)).default([]),
  /** Events it publishes and consumes, as "type@version". */
  events: z
    .object({
      publishes: z.array(z.string()).default([]),
      subscribes: z.array(z.string()).default([]),
    })
    .default({ publishes: [], subscribes: [] }),
});
export type ModuleManifest = z.infer<typeof moduleManifestSchema>;

export const moduleLayerSchema = z.array(layerEntrySchema);

/** The metadata layer a module contributes, in the shape the layering engine resolves. */
export function layerOf(manifest: Pick<ModuleManifest, 'key' | 'version'>, entries: readonly LayerEntry[]): Layer {
  return { id: `module:${manifest.key}`, kind: 'module', module: manifest.key, version: manifest.version, entries: [...entries] };
}
