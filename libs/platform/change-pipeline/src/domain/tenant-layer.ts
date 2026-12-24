import type { ComponentPatch, LayerEntry } from '@ew/shared/contracts';
import { mergeElements } from '@ew/platform/layering';
import { cloneJson } from '@ew/shared/utils';

/**
 * Apply an upsert to the tenant layer. The tenant layer holds at most one entry per component:
 * - a definition replaces the tenant's previous entry for that id;
 * - a patch merges into the tenant's previous patch (properties shallow-merged, elements merged
 *   by id, removals accumulated), so editing one model element never loses earlier edits.
 */
export function upsertEntry(entries: readonly LayerEntry[], entry: LayerEntry): LayerEntry[] {
  const at = entries.findIndex((e) => e.id === entry.id);
  const next = entries.map((e) => cloneJson(e));
  if (at < 0) return [...next, cloneJson(entry)];
  const prev = next[at];
  if (entry.op === 'define' || prev === undefined || prev.op === 'define') {
    if (entry.op === 'patch' && prev?.op === 'define') {
      next[at] = applyPatchToDefinition(prev, entry);
      return next;
    }
    next[at] = cloneJson(entry);
    return next;
  }
  next[at] = mergePatches(prev, entry);
  return next;
}

export function removeEntry(entries: readonly LayerEntry[], id: string): LayerEntry[] {
  return entries.filter((e) => e.id !== id).map((e) => cloneJson(e));
}

function mergePatches(a: ComponentPatch, b: ComponentPatch): ComponentPatch {
  const elements = b.elements === undefined ? a.elements : mergeElements(a.elements ?? [], b.elements, []);
  const removed = new Set([...(a.removeElements ?? []), ...(b.removeElements ?? [])]);
  for (const el of b.elements ?? []) {
    if (typeof el['id'] === 'string') removed.delete(el['id']);
  }
  const keptElements = elements?.filter((el) => !(b.removeElements ?? []).includes(String(el['id'])));
  const out: ComponentPatch = { op: 'patch', id: a.id };
  const props = { ...(a.props ?? {}), ...(b.props ?? {}) };
  if (Object.keys(props).length > 0) out.props = props;
  if (keptElements !== undefined && keptElements.length > 0) out.elements = keptElements;
  if (removed.size > 0) out.removeElements = [...removed];
  return out;
}

/** A tenant patching its own component: fold the patch into the definition. */
function applyPatchToDefinition(def: Extract<LayerEntry, { op: 'define' }>, patch: ComponentPatch): LayerEntry {
  const props = { ...cloneJson(def.props), ...cloneJson(patch.props ?? {}) };
  if (patch.elements !== undefined || patch.removeElements !== undefined) {
    props['elements'] = mergeElements(props['elements'], patch.elements ?? [], patch.removeElements ?? []);
  }
  return { ...cloneJson(def), props };
}
