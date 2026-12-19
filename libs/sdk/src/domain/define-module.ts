import type { LayerEntry, ModuleManifest } from '@ew/shared/contracts';
import { validateModule, type ModuleContext } from '@ew/runtime/module-host';

export interface ModuleDefinitionInput<S> {
  manifest: Omit<ModuleManifest, 'requires' | 'provides' | 'events'> & Partial<Pick<ModuleManifest, 'requires' | 'provides' | 'events'>>;
  /** Metadata the module contributes: objects, fields, views, rules (decision models), flows, workflows. */
  layer: LayerEntry[];
  /** Trusted server services (system and official tiers only). */
  server?: (ctx: ModuleContext) => S;
}

export interface ModuleDefinition<S = unknown> {
  readonly manifest: ModuleManifest;
  readonly layer: readonly LayerEntry[];
  readonly server?: ((ctx: ModuleContext) => S) | undefined;
}

/**
 * Declare a module: the default export of a module package's src/module.ts. Validates the manifest
 * and every metadata entry with the same checks the host runs at install time.
 */
export function defineModule<S>(input: ModuleDefinitionInput<S>): ModuleDefinition<S> {
  const { manifest, layer } = validateModule({ manifest: input.manifest, layer: input.layer, hasServer: input.server !== undefined });
  return Object.freeze({ manifest, layer, server: input.server });
}
