import { PROPS_SCHEMA_BY_TYPE, type ComponentType } from '@ew/shared/contracts';
import type { ResolvedComponent, ResolutionIssue } from '@ew/platform/layering';
import { stableStringify } from '@ew/shared/utils';
import type { ComponentChange, Issue } from './report';

type Components = ReadonlyMap<string, ResolvedComponent>;

export function resolutionIssues(issues: readonly ResolutionIssue[], tenantLayerId: string, changedIds: ReadonlySet<string>): Issue[] {
  const out: Issue[] = [];
  for (const i of issues) {
    const mine = i.layerId === tenantLayerId;
    if (i.kind === 'duplicateDefinition' && mine) {
      out.push({
        severity: 'error',
        code: 'DUPLICATE_DEFINITION',
        componentId: i.componentId,
        message: `${i.componentId} is already defined by a lower layer; patch it instead`,
      });
    } else if (i.kind === 'orphanPatch' && mine) {
      out.push(
        changedIds.has(i.componentId)
          ? {
              severity: 'error',
              code: 'MISSING_COMPONENT',
              componentId: i.componentId,
              message: `${i.componentId} does not exist, so it cannot be patched`,
            }
          : {
              severity: 'warning',
              code: 'ORPHANED_CUSTOMIZATION',
              componentId: i.componentId,
              message: `the customization of ${i.componentId} is kept but no longer applies: the component is gone`,
            },
      );
    } else if (i.kind === 'lockedProperty' && mine) {
      out.push({
        severity: 'error',
        code: 'LOCKED_PROPERTY',
        componentId: i.componentId,
        message: `${i.componentId}: "${i.prop ?? ''}" is locked by the layer that defines it`,
      });
    } else if (i.kind === 'elementsViaProps' && mine) {
      out.push({
        severity: 'error',
        code: 'INVALID_CHANGE',
        componentId: i.componentId,
        message: `${i.componentId}: change elements with "elements"/"removeElements", not inside props`,
      });
    }
  }
  return out;
}

/** Every effective component must still satisfy its schema after all layers are applied. */
export function propsIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  for (const c of components.values()) {
    const schema = PROPS_SCHEMA_BY_TYPE[c.type];
    const r = schema.safeParse(c.props);
    if (!r.success) {
      out.push({
        severity: 'error',
        code: 'INVALID_PROPS',
        componentId: c.id,
        message: `${c.id} is invalid: ${r.error.issues.map((x) => `${x.path.join('.')} ${x.message}`).join('; ')}`,
      });
    }
  }
  return out;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/** Cross-component references: fields and views point at objects and fields, flows at models. */
export function referenceIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  const has = (id: string): boolean => components.has(id);
  const typeOf = (id: string): ComponentType | undefined => components.get(id)?.type;
  const broken = (componentId: string, message: string): void => {
    out.push({ severity: 'error', code: 'BROKEN_REFERENCE', componentId, message });
  };
  for (const c of components.values()) {
    const p = c.props;
    const object = str(p['object']);
    if (
      (c.type === 'field' || c.type === 'view' || c.type === 'flow' || (c.type === 'model' && object !== undefined)) &&
      object !== undefined &&
      !has(`object:${object}`)
    ) {
      broken(c.id, `${c.id} refers to object "${object}", which does not exist`);
    }
    if (c.type === 'field') {
      const target = str(p['target']);
      if (target !== undefined && !has(`object:${target}`)) broken(c.id, `${c.id} points to object "${target}", which does not exist`);
    }
    if (c.type === 'view' && object !== undefined && Array.isArray(p['elements'])) {
      for (const el of p['elements']) {
        const field = typeof el === 'object' && el !== null ? str((el as Record<string, unknown>)['field']) : undefined;
        if (field !== undefined && !has(`field:${object}.${field}`))
          broken(c.id, `${c.id} shows field "${field}", which ${object} does not have`);
      }
    }
    if (c.type === 'object') {
      const flow = str(p['flow']);
      if (flow !== undefined && typeOf(flow) !== 'flow') broken(c.id, `${c.id} uses status flow "${flow}", which does not exist`);
    }
    if (c.type === 'flow' && typeof p['states'] === 'object' && p['states'] !== null) {
      for (const [state, def] of Object.entries(p['states'] as Record<string, unknown>)) {
        const on = typeof def === 'object' && def !== null ? (def as Record<string, unknown>)['on'] : undefined;
        if (typeof on !== 'object' || on === null) continue;
        for (const [event, t] of Object.entries(on as Record<string, unknown>)) {
          const guard = typeof t === 'object' && t !== null ? str((t as Record<string, unknown>)['guard']) : undefined;
          if (guard === undefined) continue;
          const g = components.get(guard);
          if (g?.type !== 'model') broken(c.id, `${c.id}: transition ${state} -> ${event} is guarded by "${guard}", which is not a model`);
          else if (g.props['purpose'] !== 'validation') broken(c.id, `${c.id}: guard "${guard}" must be a validation model`);
        }
      }
    }
  }
  return out;
}

export function diffComponents(before: Components, after: Components): ComponentChange[] {
  const out: ComponentChange[] = [];
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) out.push({ componentId: id, type: a.type, change: 'added', after: a.props });
    else if (stableStringify(b.props) !== stableStringify(a.props))
      out.push({ componentId: id, type: a.type, change: 'modified', before: b.props, after: a.props });
  }
  for (const [id, b] of before) {
    if (!after.has(id)) out.push({ componentId: id, type: b.type, change: 'removed', before: b.props });
  }
  return out.sort((x, y) => x.componentId.localeCompare(y.componentId));
}

/** Removing an object or a field loses the data stored in it. */
export function destructiveChanges(diff: readonly ComponentChange[]): string[] {
  return diff.filter((d) => d.change === 'removed' && (d.type === 'object' || d.type === 'field')).map((d) => d.componentId);
}
