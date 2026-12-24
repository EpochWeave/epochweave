import {
  PROPS_SCHEMA_BY_TYPE,
  moduleLayerSchema,
  moduleManifestSchema,
  namespaceOf,
  type LayerEntry,
  type ModuleManifest,
} from '@ew/shared/contracts';

export class ModuleValidationError extends Error {
  override readonly name = 'ModuleValidationError';
}

/** Metadata namespace of a module: its key without dashes ("crm-extras" -> "crmextras"). */
export function moduleNamespace(key: string): string {
  return key.replace(/-/g, '');
}

/**
 * Validate a module package. Run by the SDK when a module is declared, and again by the host at
 * install time, because a package from a registry is not trusted until checked.
 * - the manifest and every metadata entry are well formed;
 * - partner modules carry no server code;
 * - a module defines components only in its own namespace. It extends others by patching them, or
 *   by adding fields whose key starts with its namespace.
 */
export function validateModule(input: { manifest: unknown; layer: unknown; hasServer: boolean }): {
  manifest: ModuleManifest;
  layer: LayerEntry[];
} {
  const m = moduleManifestSchema.safeParse(input.manifest);
  if (!m.success)
    throw new ModuleValidationError(`Invalid manifest: ${m.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  const manifest = m.data;
  const l = moduleLayerSchema.safeParse(input.layer);
  if (!l.success)
    throw new ModuleValidationError(
      `${manifest.key}: invalid layer: ${l.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
    );
  const layer = l.data;
  if (manifest.tier === 'partner' && input.hasServer) {
    throw new ModuleValidationError(
      `${manifest.key}: partner modules cannot ship server code; use calculation models, flows or Wasm at extension points`,
    );
  }
  const points = new Set<string>();
  for (const x of manifest.extensions?.points ?? []) {
    if (points.has(x.id)) throw new ModuleValidationError(`${manifest.key}: extension "${x.id}" appears twice`);
    points.add(x.id);
  }
  const events = new Set<string>();
  for (const e of manifest.events.publishes) {
    const id = `${e.name}@${String(e.version)}`;
    if (events.has(id)) throw new ModuleValidationError(`${manifest.key}: event ${id} is declared twice`);
    events.add(id);
  }
  for (const ref of manifest.events.subscribes) {
    const from = ref.slice(0, ref.indexOf('.'));
    if (from !== manifest.key && !(from in manifest.requires))
      throw new ModuleValidationError(`${manifest.key}: it listens to ${ref} but does not require ${from}`);
  }
  const ns = moduleNamespace(manifest.key);
  const seen = new Set<string>();
  for (const entry of layer) {
    if (seen.has(entry.id)) throw new ModuleValidationError(`${manifest.key}: ${entry.id} appears twice`);
    seen.add(entry.id);
    if (entry.op !== 'define') continue;
    const parsed = PROPS_SCHEMA_BY_TYPE[entry.type].safeParse(entry.props);
    if (!parsed.success) {
      throw new ModuleValidationError(
        `${manifest.key}: ${entry.id} is invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      );
    }
    if (entry.type === 'object') {
      if (namespaceOf(String(entry.props['key'])) !== ns) {
        throw new ModuleValidationError(`${manifest.key}: object ${entry.id} is outside the module namespace "${ns}"`);
      }
    } else if (entry.type === 'field') {
      const objectNs = namespaceOf(String(entry.props['object']));
      if (objectNs !== ns && !String(entry.props['key']).startsWith(ns)) {
        throw new ModuleValidationError(`${manifest.key}: field ${entry.id} on ${objectNs} must have a key starting with "${ns}"`);
      }
    } else if (entry.type === 'settings') {
      // One settings component per module, named after its namespace (ADR 0025).
      if (entry.id !== `settings:${ns}`) throw new ModuleValidationError(`${manifest.key}: its settings must be called "settings:${ns}"`);
    } else if (!entry.id.startsWith(`${entry.type}:${ns}.`)) {
      throw new ModuleValidationError(`${manifest.key}: ${entry.id} must have an id starting with "${entry.type}:${ns}."`);
    }
  }
  return { manifest, layer };
}
