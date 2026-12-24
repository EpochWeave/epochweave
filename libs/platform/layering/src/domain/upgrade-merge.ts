import type { ComponentPatch, Layer, LayerEntry } from '@ew/shared/contracts';
import { deepEqual } from '@ew/shared/utils';
import { ELEMENT_PROP, ownershipOf, resolveLayers } from './resolve';

export interface UpgradeConflict {
  readonly componentId: string;
  readonly prop: string;
  /** Value in the old module version. */
  readonly base: unknown;
  /** Value in the new module version. */
  readonly module: unknown;
  /** Value set by the tenant. */
  readonly tenant: unknown;
}

export type UpgradeNoticeKind =
  | 'tenantValueKept'
  | 'redundantPatchDropped'
  | 'propertyNowLocked'
  | 'componentRemovedByModule'
  | 'resolvedTakeModule'
  | 'resolvedKeepTenant';

export interface UpgradeNotice {
  readonly kind: UpgradeNoticeKind;
  readonly componentId: string;
  readonly prop?: string;
}

export interface UpgradeMergeResult {
  /** The tenant layer entries to keep after the upgrade (customizations adjusted). */
  readonly tenantEntries: LayerEntry[];
  /** Unresolved conflicts. The upgrade cannot apply until each has a resolution. */
  readonly conflicts: UpgradeConflict[];
  readonly notices: UpgradeNotice[];
}

export type Resolutions = Readonly<Record<string, 'keepTenant' | 'takeModule'>>;

export function conflictKey(componentId: string, prop: string): string {
  return `${componentId}#${prop}`;
}

/**
 * Three-way merge for a module upgrade, per property: old module version (base), new module version
 * (module) and the tenant layer (tenant).
 * - Untouched by the tenant: upgrades automatically (nothing to do; the new layer supplies it).
 * - Tenant-owned: the tenant value is kept.
 * - Changed on both sides (customizable): a conflict, unless both agree; resolutions decide.
 * - Locked in the new version: the tenant patch is dropped with a notice.
 * - Component removed by the module: the tenant patch is kept as an orphan with a notice (no data lost).
 */
export function mergeUpgrade(params: {
  below: readonly Layer[];
  oldLayer: Layer;
  newLayer: Layer;
  above: readonly Layer[];
  tenant: Layer;
  resolutions?: Resolutions;
}): UpgradeMergeResult {
  const { below, oldLayer, newLayer, above, tenant } = params;
  const resolutions = params.resolutions ?? {};
  const oldResolved = resolveLayers([...below, oldLayer, ...above]).components;
  const newResolved = resolveLayers([...below, newLayer, ...above]).components;

  const conflicts: UpgradeConflict[] = [];
  const notices: UpgradeNotice[] = [];
  const tenantEntries: LayerEntry[] = [];

  for (const entry of tenant.entries) {
    if (entry.op === 'define') {
      tenantEntries.push(entry);
      continue;
    }
    const before = oldResolved.get(entry.id);
    const after = newResolved.get(entry.id);
    if (!after) {
      notices.push({ kind: 'componentRemovedByModule', componentId: entry.id });
      tenantEntries.push(entry);
      continue;
    }

    const keptProps: Record<string, unknown> = {};
    for (const [prop, tenantValue] of Object.entries(entry.props ?? {})) {
      const decision = decideProp(
        entry.id,
        prop,
        before?.props[prop],
        after.props[prop],
        tenantValue,
        ownershipOf(after.type, after.ownership, prop),
        resolutions,
      );
      if (decision.notice) notices.push(decision.notice);
      if (decision.conflict) conflicts.push(decision.conflict);
      if (decision.keep) keptProps[prop] = tenantValue;
    }

    const patch: ComponentPatch = { op: 'patch', id: entry.id };
    if (Object.keys(keptProps).length > 0) patch.props = keptProps;
    if (entry.elements !== undefined || entry.removeElements !== undefined) {
      if (ownershipOf(after.type, after.ownership, ELEMENT_PROP) === 'locked') {
        notices.push({ kind: 'propertyNowLocked', componentId: entry.id, prop: ELEMENT_PROP });
      } else {
        // Element patches are keyed by element id and re-apply cleanly on top of the new base.
        if (entry.elements !== undefined) patch.elements = entry.elements;
        if (entry.removeElements !== undefined) patch.removeElements = entry.removeElements;
      }
    }
    if (patch.props !== undefined || patch.elements !== undefined || patch.removeElements !== undefined) tenantEntries.push(patch);
  }

  return { tenantEntries, conflicts, notices };
}

function decideProp(
  componentId: string,
  prop: string,
  base: unknown,
  moduleValue: unknown,
  tenantValue: unknown,
  ownership: 'locked' | 'customizable' | 'tenantOwned',
  resolutions: Resolutions,
): { keep: boolean; conflict?: UpgradeConflict; notice?: UpgradeNotice } {
  if (ownership === 'locked') return { keep: false, notice: { kind: 'propertyNowLocked', componentId, prop } };
  if (ownership === 'tenantOwned') return { keep: true };
  if (deepEqual(base, moduleValue)) return { keep: true };
  if (deepEqual(tenantValue, moduleValue)) return { keep: false, notice: { kind: 'redundantPatchDropped', componentId, prop } };
  const resolution = resolutions[conflictKey(componentId, prop)];
  if (resolution === 'takeModule') return { keep: false, notice: { kind: 'resolvedTakeModule', componentId, prop } };
  if (resolution === 'keepTenant') return { keep: true, notice: { kind: 'resolvedKeepTenant', componentId, prop } };
  return { keep: true, conflict: { componentId, prop, base, module: moduleValue, tenant: tenantValue } };
}
