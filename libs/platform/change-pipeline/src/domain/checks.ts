import { FIELD_ENGINE_TYPE, flowPropsSchema, PROPS_SCHEMA_BY_TYPE, type FieldType, type ModelAggregate } from '@ew/shared/contracts';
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

/** Cross-component references: fields and views point at objects and fields. */
export function referenceIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  const has = (id: string): boolean => components.has(id);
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
  // A module's object that goes away entirely (the module was uninstalled) is archived with its
  // data, not dropped, so neither it nor its fields lose anything.
  const archived = new Set(
    diff
      .filter((d) => d.change === 'removed' && d.type === 'object' && !String(d.before?.['key']).startsWith('custom.'))
      .map((d) => String(d.before?.['key'])),
  );
  return diff
    .filter((d) => d.change === 'removed' && (d.type === 'object' || d.type === 'field'))
    .filter((d) => !archived.has(String(d.before?.[d.type === 'object' ? 'key' : 'object'])))
    .map((d) => d.componentId);
}

function isRecordType(t: unknown): t is { record: Record<string, unknown> } {
  return t !== null && typeof t === 'object' && 'record' in t && typeof t.record === 'object';
}

/** The object a link field of an object points to. */
function linkTarget(components: Components, object: string, key: string): string | undefined {
  for (const c of components.values())
    if (c.type === 'field' && c.props['object'] === object && c.props['key'] === key) return str(c.props['target']);
  return undefined;
}

function fieldsOf(components: Components, object: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of components.values()) {
    if (c.type === 'field' && c.props['object'] === object && typeof c.props['key'] === 'string' && typeof c.props['type'] === 'string')
      out.set(c.props['key'], c.props['type']);
  }
  return out;
}

/**
 * Status flows: the field exists and is a status field, every state is reachable by name, final
 * states have no way out, guards are validation models of the same object, one flow per field.
 */
export function flowIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  const err = (componentId: string, message: string, code: Issue['code'] = 'FLOW_INVALID'): void => {
    out.push({ severity: 'error', code, componentId, message });
  };
  const seen = new Map<string, string>();
  for (const c of components.values()) {
    if (c.type !== 'flow') continue;
    const parsed = flowPropsSchema.safeParse(c.props);
    if (!parsed.success) continue; // propsIssues reports it
    const f = parsed.data;
    const where = `${f.object}.${f.field}`;
    const other = seen.get(where);
    if (other !== undefined) err(c.id, `${c.id} and ${other} both drive ${where}; a field has one flow`);
    seen.set(where, c.id);
    const type = fieldsOf(components, f.object).get(f.field);
    if (type === undefined) err(c.id, `${c.id} drives field "${f.field}", which ${f.object} does not have`, 'BROKEN_REFERENCE');
    else if (type !== 'status') err(c.id, `${c.id} drives "${f.field}", a ${type} field; use a field of type status`);
    const states = new Set(Object.keys(f.states));
    if (!states.has(f.initial)) err(c.id, `${c.id}: the initial state "${f.initial}" is not one of its states`);
    for (const [name, st] of Object.entries(f.states)) {
      const on = Object.entries(st.on ?? {});
      if (st.type === 'final' && on.length > 0) err(c.id, `${c.id}: "${name}" is final but has transitions`);
      for (const [event, t] of on) {
        if (!states.has(t.target)) err(c.id, `${c.id}: ${name} --${event}--> "${t.target}", which is not a state`);
        if (t.guard === undefined) continue;
        const g = components.get(t.guard);
        if (g?.type !== 'model')
          err(c.id, `${c.id}: ${name} --${event}--> is guarded by "${t.guard}", which is not a model`, 'BROKEN_REFERENCE');
        else if (g.props['purpose'] !== 'validation') err(c.id, `${c.id}: guard "${t.guard}" must be a validation model`);
        else if (g.props['object'] !== f.object) err(c.id, `${c.id}: guard "${t.guard}" must belong to ${f.object}`);
      }
    }
    // States nobody can reach are almost always a mistake.
    const reached = new Set([f.initial]);
    const queue = [f.initial];
    while (queue.length > 0) {
      const s = queue.pop() ?? '';
      for (const t of Object.values(f.states[s]?.on ?? {})) {
        if (!reached.has(t.target)) {
          reached.add(t.target);
          queue.push(t.target);
        }
      }
    }
    for (const s of states) {
      if (!reached.has(s))
        out.push({
          severity: 'warning',
          code: 'FLOW_UNREACHABLE',
          componentId: c.id,
          message: `${c.id}: state "${s}" cannot be reached from "${f.initial}"`,
        });
    }
  }
  return out;
}

/**
 * Models that run on records (validation and routing models of an object) read the record's
 * fields as inputs: every input must be a field of the object with a matching type.
 */
export function recordModelIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  for (const c of components.values()) {
    if (c.type !== 'model') continue;
    const object = str(c.props['object']);
    const purpose = c.props['purpose'];
    if (object === undefined || (purpose !== 'validation' && purpose !== 'routing')) continue;
    const fields = fieldsOf(components, object);
    const elements = Array.isArray(c.props['elements']) ? (c.props['elements'] as Record<string, unknown>[]) : [];
    const aggregates = (c.props['aggregates'] ?? {}) as Record<string, ModelAggregate>;
    for (const [name, a] of Object.entries(aggregates)) {
      const input = elements.find((e) => e['kind'] === 'input' && e['name'] === name);
      const theirs = fieldsOf(components, a.object);
      const problem = (message: string): void => {
        out.push({
          severity: 'error',
          code: 'MODEL_INVALID',
          componentId: c.id,
          element: name,
          message: `${c.id}: aggregate "${name}" ${message}`,
        });
      };
      if (!input) problem('has no input of that name');
      if (theirs.size === 0) problem(`counts records of ${a.object}, which has no fields`);
      for (const w of a.where) {
        if (!theirs.has(w.field)) problem(`filters on "${w.field}", which is not a field of ${a.object}`);
        if (w.this !== undefined && w.this !== 'id' && !fields.has(w.this))
          problem(`compares with "${w.this}", which is not a field of ${object}`);
        if ((w.this === undefined) === (w.value === undefined)) problem(`filter on "${w.field}" needs a value or a field of this record`);
        if ((w.op === 'in') !== Array.isArray(w.value)) problem(`filter on "${w.field}" takes a list of values exactly when it tests "in"`);
      }
      let want: unknown = 'number';
      if (a.measure === 'sum') {
        const t = a.field !== undefined ? theirs.get(a.field) : undefined;
        if (t !== 'integer' && t !== 'decimal' && t !== 'money')
          problem(`adds up "${String(a.field)}", which is not a number or money field of ${a.object}`);
        else want = FIELD_ENGINE_TYPE[t];
      }
      if (input && stableStringify(input['type']) !== stableStringify(want))
        problem(`gives ${stableStringify(want)}, so its input must be of that type`);
    }
    const days = (c.props['days'] ?? {}) as Record<string, string>;
    for (const [name, field] of Object.entries(days)) {
      const input = elements.find((e) => e['kind'] === 'input' && e['name'] === name);
      const message =
        input === undefined
          ? `has no input "${name}"`
          : input['type'] !== 'date'
            ? `reads the day of "${field}" into "${name}", so that input must be a date`
            : fields.get(field) !== 'datetime'
              ? `reads the day of "${field}", which is not a date-time field of ${object}`
              : undefined;
      if (message !== undefined)
        out.push({ severity: 'error', code: 'MODEL_INVALID', componentId: c.id, element: name, message: `${c.id}: ${message}` });
    }
    for (const el of elements) {
      if (el['kind'] !== 'input' || typeof el['name'] !== 'string') continue;
      if (el['name'] in aggregates || el['name'] in days) continue;
      const type = fields.get(el['name']);
      const need = type !== undefined ? FIELD_ENGINE_TYPE[type as FieldType] : undefined;
      if (type === undefined)
        out.push({
          severity: 'error',
          code: 'BROKEN_REFERENCE',
          componentId: c.id,
          element: el['name'],
          message: `${c.id}: input "${el['name']}" is not a field of ${object}`,
        });
      else if (type === 'relation' && isRecordType(el['type'])) {
        // A link read as the linked record: its id, and fields of the linked object by their types.
        // A link of the linked record may be read as a record too: two links deep, no further.
        const elName = el['name'];
        const checkLinked = (target: string | undefined, record: Record<string, unknown>, path: string, depth: number): void => {
          const linked = target !== undefined ? fieldsOf(components, target) : new Map<string, string>();
          for (const [k, t] of Object.entries(record)) {
            if (isRecordType(t) && depth < 2 && linked.get(k) === 'relation') {
              checkLinked(linkTarget(components, target ?? '', k), t.record, `${path}.${k}`, depth + 1);
              continue;
            }
            const want = k === 'id' ? 'text' : linked.has(k) ? FIELD_ENGINE_TYPE[linked.get(k) as FieldType] : undefined;
            if (want === undefined || stableStringify(want) !== stableStringify(t))
              out.push({
                severity: 'error',
                code: 'MODEL_INVALID',
                componentId: c.id,
                element: elName,
                message:
                  want === undefined
                    ? `${c.id}: input "${path}" reads "${k}", which is not a field of ${target ?? 'the linked object'}`
                    : `${c.id}: input "${path}" reads "${k}" of the linked record, so its type must be ${stableStringify(want)}`,
              });
          }
        };
        checkLinked(linkTarget(components, object, el['name']), el['type'].record, el['name'], 1);
      } else if (need === undefined || stableStringify(need) !== stableStringify(el['type']))
        out.push({
          severity: 'error',
          code: 'MODEL_INVALID',
          componentId: c.id,
          element: el['name'],
          message: `${c.id}: input "${el['name']}" reads a ${type} field, so its type must be ${need === undefined ? 'unsupported (json fields cannot be inputs)' : stableStringify(need)}`,
        });
    }
  }
  return out;
}
