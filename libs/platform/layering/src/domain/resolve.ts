import type { ComponentType, Layer, LayerEntry, Ownership } from '@ew/shared/contracts';
import { cloneJson, isRecord } from '@ew/shared/utils';

/** Properties that identify a component. Only the defining layer may change them. */
export const STRUCTURAL_PROPS: Readonly<Record<ComponentType, readonly string[]>> = {
  object: ['key', 'managedStorage'],
  field: ['object', 'key', 'type', 'target'],
  view: ['object', 'kind'],
  model: ['object'],
  flow: ['object'],
  workflow: [],
  layout: [],
  navigation: [],
  screen: [],
  report: [],
  settings: [],
  sample: [],
  document: [],
};

/** Element arrays merge element by element (Dataverse-style form/view merge). */
export const ELEMENT_PROP = 'elements';

export interface ResolvedComponent {
  readonly id: string;
  readonly type: ComponentType;
  readonly props: Readonly<Record<string, unknown>>;
  readonly ownership: Readonly<Record<string, Ownership>>;
  /** Layer that defined the component. */
  readonly definedBy: string;
  /** Layer that supplied each top-level property's effective value. */
  readonly propSources: Readonly<Record<string, string>>;
}

export type ResolutionIssueKind = 'duplicateDefinition' | 'orphanPatch' | 'lockedProperty' | 'elementsViaProps';

export interface ResolutionIssue {
  readonly kind: ResolutionIssueKind;
  readonly layerId: string;
  readonly componentId: string;
  readonly prop?: string;
}

export interface Resolution {
  readonly components: ReadonlyMap<string, ResolvedComponent>;
  readonly issues: readonly ResolutionIssue[];
}

interface Working {
  id: string;
  type: ComponentType;
  props: Record<string, unknown>;
  ownership: Record<string, Ownership>;
  definedBy: string;
  propSources: Record<string, string>;
}

/** Effective ownership of a property: structural properties are always locked. */
export function ownershipOf(type: ComponentType, ownership: Readonly<Record<string, Ownership>>, prop: string): Ownership {
  if (STRUCTURAL_PROPS[type].includes(prop)) return 'locked';
  return ownership[prop] ?? 'customizable';
}

/**
 * Resolve a layer stack (lowest first) into effective components.
 * - The first layer to define a component owns it; later definitions are reported and ignored.
 * - Patches override properties top-down (last layer wins), except locked properties, which only the
 *   defining layer may set.
 * - `elements` merge by element id; `removeElements` removes ids.
 * - Removing a layer from the stack reveals whatever the layers below say.
 * Pure and deterministic.
 */
export function resolveLayers(layers: readonly Layer[]): Resolution {
  const components = new Map<string, Working>();
  const issues: ResolutionIssue[] = [];

  for (const layer of layers) {
    for (const entry of layer.entries) {
      applyEntry(components, issues, layer.id, entry);
    }
  }

  deriveCompanions(components, issues);
  const out = new Map<string, ResolvedComponent>();
  for (const [id, w] of components) {
    out.set(
      id,
      Object.freeze({
        ...w,
        props: Object.freeze(w.props),
        ownership: Object.freeze(w.ownership),
        propSources: Object.freeze(w.propSources),
      }),
    );
  }
  return { components: out, issues };
}

/** The layer id the platform's own derived components are attributed to. */
export const PLATFORM_LAYER = 'platform';

/**
 * Companion fields of money fields marked `convert` (ADR 0026): `<key>Rate`, the rate to the base
 * currency, and `<key>Base`, the amount in it. Added after every layer, so a workspace can turn
 * conversion on for any money field; they cannot be patched, and a component already using their
 * id is reported.
 */
function deriveCompanions(components: Map<string, Working>, issues: ResolutionIssue[]): void {
  for (const w of [...components.values()]) {
    const p = w.props;
    if (w.type !== 'field' || p['type'] !== 'money' || !isRecord(p['convert'])) continue;
    const object = p['object'];
    const key = p['key'];
    const label = typeof p['label'] === 'string' ? p['label'] : String(key);
    if (typeof object !== 'string' || typeof key !== 'string') continue;
    const companions: [string, Record<string, unknown>][] = [
      [
        `${key}Rate`,
        {
          object,
          key: `${key}Rate`,
          type: 'decimal',
          scale: 6,
          label: `Rate (${label})`,
          description: `The rate from the currency of ${label} to the workspace currency. Filled from the day's rate; you can type your own.`,
        },
      ],
      [
        `${key}Base`,
        {
          object,
          key: `${key}Base`,
          type: 'money',
          label: `${label} (base)`,
          description: `${label} at its rate, in the workspace currency.`,
        },
      ],
    ];
    for (const [k, props] of companions) {
      const id = `field:${object}.${k}`;
      if (components.has(id)) {
        issues.push({ kind: 'duplicateDefinition', layerId: PLATFORM_LAYER, componentId: id });
        continue;
      }
      const propSources: Record<string, string> = {};
      for (const prop of Object.keys(props)) propSources[prop] = PLATFORM_LAYER;
      components.set(id, { id, type: 'field', props, ownership: {}, definedBy: PLATFORM_LAYER, propSources });
    }
  }
}

function applyEntry(components: Map<string, Working>, issues: ResolutionIssue[], layerId: string, entry: LayerEntry): void {
  const existing = components.get(entry.id);
  if (entry.op === 'define') {
    if (existing) {
      issues.push({ kind: 'duplicateDefinition', layerId, componentId: entry.id });
      return;
    }
    const props = cloneJson(entry.props);
    const propSources: Record<string, string> = {};
    for (const k of Object.keys(props)) propSources[k] = layerId;
    components.set(entry.id, {
      id: entry.id,
      type: entry.type,
      props,
      ownership: { ...(entry.ownership ?? {}) },
      definedBy: layerId,
      propSources,
    });
    return;
  }

  if (!existing) {
    issues.push({ kind: 'orphanPatch', layerId, componentId: entry.id });
    return;
  }

  for (const [prop, value] of Object.entries(entry.props ?? {})) {
    if (prop === ELEMENT_PROP) {
      issues.push({ kind: 'elementsViaProps', layerId, componentId: entry.id, prop });
      continue;
    }
    if (layerId !== existing.definedBy && ownershipOf(existing.type, existing.ownership, prop) === 'locked') {
      issues.push({ kind: 'lockedProperty', layerId, componentId: entry.id, prop });
      continue;
    }
    existing.props[prop] = cloneJson(value);
    existing.propSources[prop] = layerId;
  }

  if (entry.elements !== undefined || entry.removeElements !== undefined) {
    if (layerId !== existing.definedBy && ownershipOf(existing.type, existing.ownership, ELEMENT_PROP) === 'locked') {
      issues.push({ kind: 'lockedProperty', layerId, componentId: entry.id, prop: ELEMENT_PROP });
      return;
    }
    existing.props[ELEMENT_PROP] = mergeElements(existing.props[ELEMENT_PROP], entry.elements ?? [], entry.removeElements ?? []);
    existing.propSources[ELEMENT_PROP] = layerId;
  }
}

/**
 * Merge element patches into a base element list by id. Existing elements are shallow-merged in place,
 * new ones are appended, removed ids are dropped, then elements with an explicit `position` are sorted
 * stably by it.
 */
export function mergeElements(
  base: unknown,
  patches: readonly Record<string, unknown>[],
  remove: readonly string[],
): Record<string, unknown>[] {
  const list: Record<string, unknown>[] = Array.isArray(base) ? base.filter(isRecord).map((e) => ({ ...e })) : [];
  for (const patch of patches) {
    const id = patch['id'];
    if (typeof id !== 'string') continue;
    const at = list.findIndex((e) => e['id'] === id);
    if (at >= 0) list[at] = { ...list[at], ...cloneJson(patch) };
    else list.push(cloneJson(patch));
  }
  const removed = new Set(remove);
  const kept = list.filter((e) => typeof e['id'] === 'string' && !removed.has(e['id']));
  return kept
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      const pa = typeof a.e['position'] === 'number' ? a.e['position'] : a.i;
      const pb = typeof b.e['position'] === 'number' ? b.e['position'] : b.i;
      return pa - pb || a.i - b.i;
    })
    .map(({ e }) => e);
}
