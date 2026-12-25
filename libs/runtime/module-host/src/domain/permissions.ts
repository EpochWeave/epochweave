import type { LayerEntry, ModuleManifest } from '@ew/shared/contracts';
import { moduleNamespace } from './validate-module';

/**
 * What a module may do once installed, for reviewers and for the people installing it (ADR 0030):
 * the objects it adds, what of other modules it changes, where its WebAssembly runs, which modules
 * it needs and which events it listens to.
 */
export interface ModulePermissions {
  readonly objects: string[];
  readonly changes: string[];
  readonly extensions: { readonly id: string; readonly point: string; readonly object?: string; readonly reads: string[] }[];
  readonly requires: string[];
  readonly listens: string[];
  readonly publishes: string[];
}

/** The part of a component id after its type: "field:accounting.invoice.total" → "accounting.invoice.total". */
const target = (id: string): string => id.slice(id.indexOf(':') + 1);
const nsOf = (key: string): string => key.split('.')[0] ?? key;

export function modulePermissions(manifest: ModuleManifest, layer: readonly LayerEntry[]): ModulePermissions {
  const ns = moduleNamespace(manifest.key);
  const objects: string[] = [];
  const changes: string[] = [];
  for (const e of layer) {
    if (e.op === 'define' && e.type === 'object') objects.push(String(e.props['key']));
    // Anything aimed at another module's namespace changes that module: patches, and fields on its objects.
    else if (nsOf(target(e.id)) !== ns) changes.push(e.id);
  }
  return {
    objects: objects.sort(),
    changes: changes.sort(),
    extensions: (manifest.extensions?.points ?? []).map((p) => ({
      id: p.id,
      point: p.point,
      ...(p.object !== undefined ? { object: p.object } : {}),
      reads: [...(p.reads ?? [])],
    })),
    requires: Object.keys(manifest.requires).sort(),
    listens: [...manifest.events.subscribes].sort(),
    publishes: manifest.events.publishes.map((e) => `${manifest.key}.${e.name}@${String(e.version)}`).sort(),
  };
}
