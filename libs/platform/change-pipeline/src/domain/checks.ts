import {
  FIELD_ENGINE_TYPE,
  fieldPropsSchema,
  formProblems,
  formUseSchema,
  type FieldProps,
  flowPropsSchema,
  PROPS_SCHEMA_BY_TYPE,
  settingsPropsSchema,
  settingValueIssue,
  WORKSPACE_SETTING_NAMES,
  type FieldType,
  type ModelAggregate,
} from '@ew/shared/contracts';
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
    if (c.type === 'object') {
      const layout = str(p['layout']);
      if (layout !== undefined && !has(layout)) broken(c.id, `${c.id} uses layout "${layout}", which does not exist`);
      const pic = p['picture'];
      const picField = typeof pic === 'object' && pic !== null ? str((pic as Record<string, unknown>)['field']) : undefined;
      if (picField !== undefined && !has(`field:${str(p['key']) ?? ''}.${picField}`))
        broken(c.id, `${c.id} takes its picture from "${picField}", which it does not have`);
    }
    if (c.type === 'field' && p['parent'] === true && p['type'] !== 'relation')
      out.push({
        severity: 'error',
        code: 'INVALID_PROPS',
        componentId: c.id,
        message: `${c.id}: only a relation can mark its record as part of another`,
      });
  }
  out.push(
    ...layoutIssues(components),
    ...navigationIssues(components),
    ...screenIssues(components),
    ...sequenceIssues(components),
    ...reportIssues(components),
    ...settingsIssues(components),
  );
  return out;
}

/** The type of a named setting ("workspace.baseCurrency", "accounting.invoiceNumbering"), or undefined when there is none. */
function settingType(components: Components, name: string): string | undefined {
  const [scope = '', key = ''] = name.split('.');
  if (scope === 'workspace') return (WORKSPACE_SETTING_NAMES as readonly string[]).includes(key) ? 'text' : undefined;
  const p = settingsPropsSchema.safeParse(components.get(`settings:${scope}`)?.props);
  return p.success ? p.data.elements.find((e) => e.id === key)?.type : undefined;
}

/**
 * Settings (ADR 0025) and conversion (ADR 0026): settings components and their values; models that
 * read settings and rates; sequences that take their pattern from a setting; money fields marked
 * convert.
 */
function settingsIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  const bad = (componentId: string, message: string, element?: string): void => {
    out.push({
      severity: 'error',
      code: 'INVALID_PROPS',
      componentId,
      ...(element !== undefined ? { element } : {}),
      message: `${componentId}: ${message}`,
    });
  };
  for (const c of components.values()) {
    if (c.type === 'settings') {
      if (!/^settings:[a-z][a-z0-9]{0,19}$/.test(c.id))
        bad(c.id, 'settings are named settings:<module namespace>, like settings:accounting');
      const p = settingsPropsSchema.safeParse(c.props);
      if (!p.success) continue;
      const seen = new Set<string>();
      for (const e of p.data.elements) {
        if (seen.has(e.id)) bad(c.id, `two settings are called "${e.id}"`, e.id);
        seen.add(e.id);
        if (e.type === 'select' && (e.options ?? []).length === 0) bad(c.id, `${e.label} is a choice but has no options`, e.id);
        if (e.type === 'record' && (e.target === undefined || !components.has(`object:${e.target}`)))
          bad(c.id, `${e.label} picks records of "${e.target ?? ''}", which does not exist`, e.id);
        for (const [what, v] of [
          ['default', e.default],
          ['value', e.value],
        ] as const) {
          if (v === undefined) continue;
          const issue = settingValueIssue({ ...e, required: false }, v);
          if (issue !== undefined) bad(c.id, `its ${what}: ${issue}`, e.id);
        }
      }
      continue;
    }
    if (c.type === 'field') {
      const object = str(c.props['object']) ?? '';
      const convert = c.props['convert'];
      if (typeof convert === 'object' && convert !== null) {
        if (c.props['type'] !== 'money') bad(c.id, 'only a money field can be converted to the base currency');
        if ((str(c.props['key']) ?? '').length > 36)
          bad(c.id, 'a converted field’s key is at most 36 characters (its companions add "Rate" and "Base")');
        const date = str((convert as Record<string, unknown>)['date']);
        const t = date !== undefined ? str(components.get(`field:${object}.${date}`)?.props['type']) : undefined;
        if (date !== undefined && t !== 'date' && t !== 'datetime')
          bad(c.id, `it converts on "${date}", which is not a date field of ${object}`);
      }
      const seq = c.props['sequence'];
      const ps = typeof seq === 'object' && seq !== null ? str((seq as Record<string, unknown>)['patternSetting']) : undefined;
      if (ps !== undefined && settingType(components, ps) !== 'pattern')
        bad(c.id, `its numbering comes from "${ps}", which is not a pattern setting`);
      continue;
    }
    if (c.type !== 'model') continue;
    const elements = elementsOf(c);
    const inputOf = (name: string): El | undefined => elements.find((e) => e['kind'] === 'input' && e['name'] === name);
    const object = str(c.props['object']);
    for (const [name, setting] of Object.entries((c.props['settings'] ?? {}) as Record<string, string>)) {
      const t = settingType(components, setting);
      const input = inputOf(name);
      if (t === undefined) bad(c.id, `input "${name}" reads setting "${setting}", which does not exist`, name);
      else if (!input) bad(c.id, `reads setting "${setting}" into "${name}", but has no input of that name`, name);
      else {
        const want = t === 'boolean' ? 'bool' : t === 'number' ? 'number' : t === 'date' ? 'date' : 'text';
        if (input['type'] !== want) bad(c.id, `input "${name}" reads a ${t} setting, so its type must be ${want}`, name);
      }
    }
    for (const [name, spec] of Object.entries((c.props['rates'] ?? {}) as Record<string, { amount: string[]; date?: string }>)) {
      const input = inputOf(name);
      if (!input) bad(c.id, `has a rate "${name}" but no input of that name`, name);
      else if (input['type'] !== 'number') bad(c.id, `input "${name}" holds a rate, so its type must be number`, name);
      if (object === undefined) {
        bad(c.id, 'reads rates, so it must belong to an object', name);
        continue;
      }
      for (const a of spec.amount)
        if (str(components.get(`field:${object}.${a}`)?.props['type']) !== 'money')
          bad(c.id, `rate "${name}" follows "${a}", which is not a money field of ${object}`, name);
      if (spec.date !== undefined) {
        const [first = '', second] = spec.date.split('.');
        const target = second !== undefined ? str(components.get(`field:${object}.${first}`)?.props['target']) : object;
        const t = str(components.get(`field:${target ?? ''}.${second ?? first}`)?.props['type']);
        if (t !== 'date' && t !== 'datetime') bad(c.id, `rate "${name}" is taken on "${spec.date}", which is not a date field`, name);
      }
    }
  }
  return out;
}

/**
 * A sequence numbers a text field: its tokens name fields of the same object, its date is a date
 * field, and it is given on create or in a state of one of the object's flows (ADR 0021).
 */
function sequenceIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  for (const c of components.values()) {
    if (c.type !== 'field') continue;
    const seq = c.props['sequence'];
    if (typeof seq !== 'object' || seq === null) continue;
    const bad = (message: string): void => {
      out.push({ severity: 'error', code: 'INVALID_PROPS', componentId: c.id, message: `${c.id}: ${message}` });
    };
    const object = str(c.props['object']) ?? '';
    const s = seq as Record<string, unknown>;
    if (c.props['type'] !== 'text') bad('only a text field can be numbered by a sequence');
    const fieldOf = (key: string): ResolvedComponent | undefined => components.get(`field:${object}.${key}`);
    for (const m of (str(s['pattern']) ?? '').matchAll(/\{([^}]+)\}/g)) {
      const token = m[1] ?? '';
      if (/^#+$/.test(token) || ['YYYY', 'YY', 'MM'].includes(token)) continue;
      if (!fieldOf(token)) bad(`the pattern uses {${token}}, which ${object} does not have`);
      else if (token === c.props['key']) bad('the pattern cannot use the numbered field itself');
    }
    const date = str(s['date']);
    if (date !== undefined && !['date', 'datetime'].includes(str(fieldOf(date)?.props['type']) ?? ''))
      bad(`its date "${date}" is not a date field of ${object}`);
    const on = str(s['on']);
    if (on !== undefined && on !== 'create') {
      const inFlow = [...components.values()].some(
        (f) =>
          f.type === 'flow' &&
          f.props['object'] === object &&
          typeof f.props['states'] === 'object' &&
          f.props['states'] !== null &&
          on in f.props['states'],
      );
      if (!inFlow) bad(`it is given in state "${on}", which no flow of ${object} has`);
    }
  }
  return out;
}

type El = Record<string, unknown>;
const elementsOf = (c: ResolvedComponent): El[] =>
  Array.isArray(c.props['elements']) ? c.props['elements'].filter((e): e is El => typeof e === 'object' && e !== null) : [];
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * A layout serves every object whose `layout` names it. Each field it shows must exist on at least
 * one of them (objects without it skip it); other references must exist outright.
 */
function layoutIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  const objects = [...components.values()].filter((c) => c.type === 'object');
  for (const c of components.values()) {
    if (c.type !== 'layout') continue;
    const bad = (message: string): void => {
      out.push({ severity: 'error', code: 'BROKEN_REFERENCE', componentId: c.id, message: `${c.id}: ${message}` });
    };
    const users = objects.filter((o) => o.props['layout'] === c.id).map((o) => String(o.props['key']));
    const somewhere = (field: string): boolean => users.length === 0 || users.some((o) => components.has(`field:${o}.${field}`));
    // A lines block shows the records that are part of the page's record: its columns are fields of
    // those line objects (a relation marked parent that points at one of the layout's objects).
    const lineObjects = [...components.values()]
      .filter((x) => x.type === 'field' && x.props['parent'] === true && users.includes(str(x.props['target']) ?? ''))
      .map((x) => str(x.props['object']) ?? '');
    const onLines = (field: string): boolean => users.length === 0 || lineObjects.some((o) => components.has(`field:${o}.${field}`));
    const els = elementsOf(c);
    const ids = new Map(els.map((e) => [String(e['id']), String(e['kind'])]));
    if (ids.size !== els.length) bad('two elements share an id');
    for (const e of els) {
      const id = String(e['id']);
      const kind = e['kind'];
      const parent = str(e['parent']);
      if (kind === 'field' && (parent === undefined || ids.get(parent) !== 'section')) bad(`field element "${id}" must sit in a section`);
      if (kind === 'block' && (parent === undefined || ids.get(parent) !== 'tab')) bad(`block "${id}" must sit in a tab`);
      if (kind === 'field' && str(e['field']) === undefined) bad(`field element "${id}" names no field`);
      if (kind === 'block' && str(e['block']) === undefined) bad(`block "${id}" does not say which block it is`);
      if (kind === 'action' && str(e['action']) === undefined) bad(`action "${id}" does not say what it does`);
      // Lines and document blocks show the record's lines: their columns are fields of the line objects.
      const lines = e['block'] === 'lines' || e['block'] === 'document';
      const fields = [
        str(e['field']),
        ...strs(e['columns']).map((x) => (str(e['object']) === undefined && !lines ? x : undefined)),
        ...strs(e['fields']),
        ...strs(e['totals']),
      ];
      for (const f of fields) if (f !== undefined && !somewhere(f)) bad(`"${f}" is not a field of ${users.join(', ')}`);
      if (lines)
        for (const col of strs(e['columns']))
          if (!onLines(col)) bad(`"${col}" is not a field of the lines of ${users.join(', ')} (${lineObjects.join(', ') || 'none'})`);
      const other = str(e['object']);
      if (other !== undefined) {
        if (!components.has(`object:${other}`)) bad(`block "${id}" shows "${other}", which does not exist`);
        for (const col of strs(e['columns'])) if (!components.has(`field:${other}.${col}`)) bad(`"${col}" is not a field of ${other}`);
        const via = str(e['via']);
        if (via !== undefined && !components.has(`field:${other}.${via}`)) bad(`"${via}" is not a field of ${other}`);
      }
      for (const fig of Array.isArray(e['figures']) ? (e['figures'] as El[]) : []) {
        const f = str(fig['field']);
        const n = str(fig['count']);
        if (f !== undefined && !somewhere(f)) bad(`"${f}" is not a field of ${users.join(', ')}`);
        if (n !== undefined && !components.has(`object:${n}`)) bad(`a figure counts "${n}", which does not exist`);
      }
      if (e['action'] === 'workflow') {
        const ref = str(e['ref']);
        if (ref === undefined || !components.has(ref)) bad(`action "${id}" runs a workflow that does not exist`);
      }
    }
  }
  return out;
}

function navigationIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  for (const c of components.values()) {
    if (c.type !== 'navigation') continue;
    const bad = (message: string): void => {
      out.push({ severity: 'error', code: 'BROKEN_REFERENCE', componentId: c.id, message: `${c.id}: ${message}` });
    };
    if (c.id !== 'navigation:workspace') bad('a workspace has one navigation, "navigation:workspace"');
    const els = elementsOf(c);
    const kinds = new Map(els.map((e) => [String(e['id']), String(e['kind'])]));
    for (const e of els) {
      const id = String(e['id']);
      const parent = str(e['parent']);
      if (parent !== undefined && kinds.get(parent) !== 'folder') bad(`"${id}" sits in "${parent}", which is not a folder`);
      const object = str(e['object']);
      if (object !== undefined && !components.has(`object:${object}`)) bad(`"${id}" opens "${object}", which does not exist`);
      const need = { object: 'object', view: 'view', screen: 'screen', report: 'report', link: 'url', page: 'page' }[String(e['kind'])];
      if (need !== undefined && e[need] === undefined) bad(`"${id}" needs "${need}"`);
      for (const k of ['view', 'screen', 'report'] as const) {
        const ref = str(e[k]);
        if (ref !== undefined && !components.has(ref)) bad(`"${id}" opens ${ref}, which does not exist`);
      }
    }
  }
  return out;
}

/**
 * A report (ADR 0024): each dataset names fields of its object or of a record one relation away
 * ("entry.date"); measures add up numbers and money; dimensions bucket only dates; a statement's
 * value, columns and totals use what it defines, without circles; each block shows a dataset whose
 * shape fits its kind. Formulas are typed by the engine in the pipeline (report-checks.ts).
 */
function reportIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  const fieldOf = (object: string, key: string): ResolvedComponent | undefined => components.get(`field:${object}.${key}`);
  const records = (v: unknown): El[] => (Array.isArray(v) ? v.filter((x): x is El => typeof x === 'object' && x !== null) : []);
  const NUMERIC = ['integer', 'decimal', 'money'];
  for (const c of components.values()) {
    if (c.type !== 'report') continue;
    const bad = (message: string): void => {
      out.push({ severity: 'error', code: 'BROKEN_REFERENCE', componentId: c.id, message: `${c.id}: ${message}` });
    };
    const datasets = (typeof c.props['datasets'] === 'object' && c.props['datasets'] !== null ? c.props['datasets'] : {}) as Record<
      string,
      El
    >;
    /** What blocks may rely on, per dataset. */
    const shapes = new Map<string, { kind: string; dims: { bucket?: string }[]; values: Set<string>; rows: Set<string> }>();
    for (const [dsId, ds] of Object.entries(datasets)) {
      const object = str(ds['object']) ?? '';
      const where = `dataset "${dsId}"`;
      if (!components.has(`object:${object}`)) {
        bad(`${where} reports on "${object}", which does not exist`);
        continue;
      }
      const resolve = (path: string): { object: string; field: ResolvedComponent } | string => {
        const [first = '', second] = path.split('.');
        const f = fieldOf(object, first);
        if (!f) return `"${first}" is not a field of ${object}`;
        if (second === undefined) return { object, field: f };
        const target = str(f.props['target']);
        if (f.props['type'] !== 'relation' || target === undefined) return `"${first}" is not a relation of ${object}`;
        const g = fieldOf(target, second);
        return g ? { object: target, field: g } : `"${second}" is not a field of ${target}`;
      };
      const check = (path: unknown, what: string): { object: string; field: ResolvedComponent } | undefined => {
        const r = resolve(str(path) ?? '');
        if (typeof r === 'string') {
          bad(`${where}, ${what}: ${r}`);
          return undefined;
        }
        return r;
      };
      const typeOf = (r: { field: ResolvedComponent } | undefined): string => str(r?.field.props['type']) ?? '';
      if (ds['date'] !== undefined) {
        const d = check(ds['date'], 'its date');
        if (d && !['date', 'datetime'].includes(typeOf(d))) bad(`${where}: its date "${str(ds['date']) ?? ''}" is not a date field`);
      }
      for (const fl of records(ds['filter'])) check(fl['field'], 'a filter');
      const kind = str(ds['kind']);
      if (kind === 'groups') {
        const values = new Set<string>();
        const ids = new Set<string>();
        const dims: { bucket?: string }[] = [];
        for (const d of records(ds['dimensions'])) {
          const id = String(d['id']);
          if (ids.has(id)) bad(`${where}: "${id}" is used twice`);
          ids.add(id);
          const r = check(d['field'], `dimension "${id}"`);
          const bucket = str(d['bucket']);
          if (r && bucket !== undefined) {
            const t = typeOf(r);
            if (t !== 'date' && t !== 'datetime') bad(`${where}: dimension "${id}" buckets "${String(d['field'])}", which is not a date`);
            else if (bucket === 'hour' && t !== 'datetime') bad(`${where}: dimension "${id}" groups by hour, which needs a date-time`);
          }
          if (r && (typeOf(r) === 'multiSelect' || typeOf(r) === 'json')) bad(`${where}: "${String(d['field'])}" cannot be grouped by`);
          const target = r ? str(r.field.props['target']) : undefined;
          for (const lf of strs(d['labelFields']))
            if (target === undefined || !fieldOf(target, lf))
              bad(`${where}: dimension "${id}" names its values by "${lf}", which ${target ?? 'it'} does not have`);
          dims.push(bucket !== undefined ? { bucket } : {});
        }
        for (const m of records(ds['measures'])) {
          const id = String(m['id']);
          if (ids.has(id)) bad(`${where}: "${id}" is used twice`);
          ids.add(id);
          values.add(id);
          const op = str(m['op']);
          const field = str(m['field']);
          for (const fl of records(m['filter'])) check(fl['field'], `measure "${id}"'s filter`);
          if (op === 'count') {
            if (field !== undefined) bad(`${where}: measure "${id}" counts records, so it takes no field`);
            continue;
          }
          const f = field !== undefined ? fieldOf(object, field) : undefined;
          if (!f) {
            bad(`${where}: measure "${id}" needs a field of ${object}${field !== undefined ? `; "${field}" is not one` : ''}`);
            continue;
          }
          if (op !== 'countDistinct' && !NUMERIC.includes(str(f.props['type']) ?? ''))
            bad(`${where}: measure "${id}" adds up "${field ?? ''}", which is not a number or money field`);
        }
        for (const fm of records(ds['formulas'])) {
          const id = String(fm['id']);
          if (ids.has(id)) bad(`${where}: "${id}" is used twice`);
          ids.add(id);
          values.add(id);
        }
        const sort = ds['sort'] as El | undefined;
        if (sort && str(sort['by']) !== 'key' && !values.has(str(sort['by']) ?? ''))
          bad(`${where} sorts by "${String(sort['by'])}", which is not one of its measures`);
        for (const id of strs(ds['cumulative'])) if (!values.has(id)) bad(`${where}: "${id}" to run a total of is not one of its measures`);
        if (ds['other'] === true && ds['top'] === undefined) bad(`${where}: "other" needs "top"`);
        if (strs(ds['cumulative']).length > 0 && dims.length === 0) bad(`${where}: running totals need a dimension`);
        shapes.set(dsId, { kind, dims, values, rows: new Set() });
      } else if (kind === 'statement') {
        const sums = typeof ds['sums'] === 'object' && ds['sums'] !== null ? (ds['sums'] as Record<string, unknown>) : {};
        for (const [name, field] of Object.entries(sums)) {
          const f = fieldOf(object, str(field) ?? '');
          if (!f || !NUMERIC.includes(str(f.props['type']) ?? ''))
            bad(`${where}: its sum "${name}" adds up "${String(field)}", which is not a number or money field of ${object}`);
        }
        const value = (ds['value'] ?? {}) as Record<string, unknown>;
        for (const n of [...strs(value['add']), ...strs(value['subtract'])])
          if (!(n in sums)) bad(`${where}: its value uses "${n}", which is not one of its sums`);
        for (const col of records(ds['columns'])) {
          const show = str(col['show']) ?? '';
          if (!['value', 'positive', 'negative'].includes(show) && !(show in sums))
            bad(`${where}: column "${String(col['id'])}" shows "${show}", which is not one of its sums`);
        }
        const rows = records(ds['elements']);
        const ids = new Map(rows.map((r) => [String(r['id']), r]));
        if (ids.size !== rows.length) bad(`${where}: two rows share an id`);
        for (const r of rows) {
          const id = String(r['id']);
          for (const fl of records(r['filter'])) check(fl['field'], `row "${id}"`);
          const by = r['by'] !== undefined ? check(r['by'], `row "${id}" groups by`) : undefined;
          const target = by ? str(by.field.props['target']) : undefined;
          for (const lf of strs(r['labelFields']))
            if (target === undefined || !fieldOf(target, lf))
              bad(`${where}: row "${id}" names its lines by "${lf}", which ${target ?? 'its grouping'} does not have`);
          for (const part of records(r['of']))
            if (!ids.has(String(part['row']))) bad(`${where}: total "${id}" adds up "${String(part['row'])}", which is not a row`);
        }
        const visiting = new Set<string>();
        const done = new Set<string>();
        const visit = (id: string): boolean => {
          if (done.has(id)) return false;
          if (visiting.has(id)) return true;
          visiting.add(id);
          const loop = records(ids.get(id)?.['of']).some((pt) => visit(String(pt['row'])));
          visiting.delete(id);
          done.add(id);
          return loop;
        };
        for (const id of ids.keys())
          if (visit(id)) {
            bad(`${where}: total "${id}" adds itself up through other totals`);
            break;
          }
        shapes.set(dsId, { kind, dims: [], values: new Set(), rows: new Set(ids.keys()) });
      } else if (kind === 'records') {
        for (const f of strs(ds['fields'])) if (!fieldOf(object, f)) bad(`${where} shows "${f}", which is not a field of ${object}`);
        for (const fl of records(ds['filter']))
          if (String(fl['field']).includes('.')) bad(`${where}: a list filters on its own fields only`);
        const sort = ds['sort'] as El | undefined;
        if (sort && !fieldOf(object, str(sort['field']) ?? ''))
          bad(`${where} sorts by "${String(sort['field'])}", which is not a field of ${object}`);
        shapes.set(dsId, { kind, dims: [], values: new Set(), rows: new Set() });
      }
    }

    const blocks = elementsOf(c);
    const blockIds = new Set<string>();
    for (const b of blocks) {
      const id = String(b['id']);
      const kind = str(b['kind']) ?? '';
      const at = `block "${id}"`;
      if (blockIds.has(id)) bad(`two blocks are called "${id}"`);
      blockIds.add(id);
      if (kind === 'text') continue;
      const dsId = str(b['dataset']);
      const shape = dsId !== undefined ? shapes.get(dsId) : undefined;
      if (dsId === undefined || !(dsId in datasets)) {
        bad(`${at} shows ${dsId === undefined ? 'no dataset' : `dataset "${dsId}", which this report does not have`}`);
        continue;
      }
      if (!shape) continue;
      const options = (b['options'] ?? {}) as El;
      const chosen = strs(b['measures']);
      for (const m of chosen) if (!shape.values.has(m)) bad(`${at} shows "${m}", which is not a measure of "${dsId}"`);
      const values = chosen.length > 0 ? chosen.length : shape.values.size > 0 ? 1 : 0;
      const dims = shape.dims.length;
      const need = (ok: boolean, what: string): void => {
        if (!ok) bad(`${at}: a ${kind} block ${what}`);
      };
      const groups = shape.kind === 'groups';
      switch (kind) {
        case 'kpi':
        case 'gauge':
        case 'progress': {
          need(groups, 'shows a groups dataset');
          const target = options['target'];
          if (kind !== 'kpi') need(target !== undefined, 'needs a target');
          if (typeof target === 'string' && !shape.values.has(target)) bad(`${at}: its target "${target}" is not a measure of "${dsId}"`);
          if (options['trend'] === true) need(shape.dims[0]?.bucket !== undefined, 'with a trend needs a date dimension');
          break;
        }
        case 'line':
        case 'area':
        case 'bar':
        case 'stackedBar':
          need(groups && dims >= 1, 'needs a groups dataset with a dimension');
          if (dims === 2) need(values === 1, 'split into series by a second dimension shows one measure');
          break;
        case 'combo':
          need(groups && dims === 1, 'needs a groups dataset with one dimension');
          for (const l of strs(options['lines']))
            if (!(chosen.length > 0 ? chosen : [...shape.values]).includes(l)) bad(`${at} draws "${l}" as a line, but does not show it`);
          break;
        case 'donut':
        case 'treemap':
          need(groups && dims === 1 && values === 1, 'needs a groups dataset with one dimension and one measure');
          break;
        case 'funnel':
          need(
            groups && ((dims === 1 && values === 1) || (dims === 0 && values >= 2)),
            'needs one dimension and one measure, or two or more measures as its steps',
          );
          break;
        case 'heatmap':
          need(groups && dims === 2 && values === 1, 'needs a groups dataset with two dimensions and one measure');
          break;
        case 'calendar':
          need(
            groups && dims === 1 && shape.dims[0]?.bucket === 'day' && values === 1,
            'needs one dimension bucketed by day and one measure',
          );
          break;
        case 'scatter':
          need(groups && dims === 1 && (values === 2 || values === 3), 'needs one dimension (the points) and two or three measures');
          break;
        case 'waterfall': {
          const steps = records(options['steps']);
          need(steps.length >= 2, 'needs two or more steps');
          for (const st of steps) {
            if (st['total'] === true) continue;
            if (shape.kind === 'statement') {
              if (!shape.rows.has(str(st['row']) ?? ''))
                bad(`${at}: step "${String(st['label'])}" uses row "${String(st['row'])}", which "${dsId}" does not have`);
            } else if (groups) {
              if (!shape.values.has(str(st['measure']) ?? ''))
                bad(`${at}: step "${String(st['label'])}" uses measure "${String(st['measure'])}", which "${dsId}" does not have`);
              need(dims === 0, 'over a groups dataset uses one without dimensions');
            } else need(false, 'shows a statement or groups dataset');
          }
          break;
        }
        case 'table':
          need(groups || shape.kind === 'records', 'shows a groups or records dataset');
          break;
        case 'pivot':
          need(groups && dims === 2, 'needs a groups dataset with two dimensions');
          break;
        case 'statement':
          need(shape.kind === 'statement', 'shows a statement dataset');
          break;
      }
    }
  }
  return out;
}

const isEl = (v: unknown): v is El => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every field a screen's interface shows, saves in, or has rules about, by object. */
function interfaceFields(use: El): { readonly object: string; readonly fields: readonly string[] }[] {
  const names = (v: unknown): string[] => Object.values(isEl(v) ? v : {}).flatMap((m) => str(isEl(m) ? m['field'] : m) ?? []);
  const rules = (Array.isArray(use['rules']) ? use['rules'] : []).filter(isEl).flatMap((r) => {
    const about = isEl(r['if']) ? str(r['if']['field']) : undefined;
    return [
      ...(about !== undefined && !about.startsWith('~') ? [about] : []),
      ...(str(r['field']) !== undefined ? [str(r['field']) ?? ''] : []),
    ];
  });
  const extra = Array.isArray(use['extra']) ? use['extra'].flatMap((k) => str(k) ?? []) : [];
  const saves = use['saves'];
  const lines = isEl(saves) ? saves['lines'] : undefined;
  return [
    { object: str(use['object']) ?? '', fields: [...names(use['fields']), ...extra, ...rules] },
    ...(isEl(saves) ? [{ object: str(saves['object']) ?? '', fields: names(saves['fields']) }] : []),
    ...(isEl(lines) ? [{ object: str(lines['object']) ?? '', fields: [str(lines['parent']) ?? '', ...names(lines['fields'])] }] : []),
  ];
}

function screenIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  for (const c of components.values()) {
    if (c.type !== 'screen') continue;
    const bad = (message: string): void => {
      out.push({ severity: 'error', code: 'BROKEN_REFERENCE', componentId: c.id, message: `${c.id}: ${message}` });
    };
    const use = c.props['interface'];
    if (isEl(use))
      for (const { object, fields } of interfaceFields(use)) {
        if (!components.has(`object:${object}`)) bad(`its interface uses "${object}", which does not exist`);
        else for (const f of fields) if (!components.has(`field:${object}.${f}`)) bad(`"${f}" is not a field of ${object}`);
      }
    const form = formUseSchema.safeParse(c.props['form']);
    if (form.success) {
      const { object } = form.data;
      const fieldsOf = (o: string): FieldProps[] =>
        [...components.values()].flatMap((x) => {
          const f = x.type === 'field' && x.props['object'] === o ? fieldPropsSchema.safeParse(x.props) : undefined;
          return f?.success === true ? [f.data] : [];
        });
      if (!components.has(`object:${object}`)) bad(`its form makes "${object}", which does not exist`);
      else formProblems(form.data, fieldsOf).forEach(bad);
    }
    for (const e of elementsOf(c)) {
      const object = str(e['object']) ?? '';
      if (!components.has(`object:${object}`)) {
        bad(`"${String(e['id'])}" shows "${object}", which does not exist`);
        continue;
      }
      for (const k of ['subtitle', 'groupBy', 'total'] as const) {
        const f = str(e[k]);
        if (f !== undefined && !components.has(`field:${object}.${f}`)) bad(`"${f}" is not a field of ${object}`);
      }
      const lines = e['lines'];
      if (typeof lines === 'object' && lines !== null) {
        const l = lines as El;
        const lo = str(l['object']) ?? '';
        if (!components.has(`object:${lo}`)) bad(`lines of "${lo}", which does not exist`);
        for (const k of ['via', 'item', 'quantity'] as const) {
          const f = str(l[k]);
          if (f !== undefined && !components.has(`field:${lo}.${f}`)) bad(`"${f}" is not a field of ${lo}`);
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
        // One relation away: "payment.status" is the status of the record the payment field points to.
        const [first = '', second] = w.field.split('.');
        if (second === undefined) {
          if (!theirs.has(w.field)) problem(`filters on "${w.field}", which is not a field of ${a.object}`);
        } else {
          const target = str(components.get(`field:${a.object}.${first}`)?.props['target']);
          if (theirs.get(first) !== 'relation' || target === undefined)
            problem(`filters through "${first}", which is not a relation of ${a.object}`);
          else if (!fieldsOf(components, target).has(second)) problem(`filters on "${w.field}", but ${target} has no field "${second}"`);
        }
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
      const filled = {
        ...(c.props['settings'] as Record<string, unknown> | undefined),
        ...(c.props['rates'] as Record<string, unknown> | undefined),
      };
      if (el['name'] in filled) continue;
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
