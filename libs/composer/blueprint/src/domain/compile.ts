import { sequenceSchema, type ComponentType, type LayerEntry } from '@ew/shared/contracts';
import type { Blueprint, BlueprintField, BlueprintObject } from './blueprint';
import { keyOf, sameName } from './keys';
import { compileCalculation } from './calculations';
import { compileDocument } from './documents';
import { compileLimit } from './limits';
import { compileReport } from './reports';
import { compileRules, literal, type CompiledRule, type RuleField } from './rules';
import { freshIds, Setup, type NamedObject } from './setup';
import { rolesNamed, type NamedRole } from './roles';
import { compileWorkflow } from './workflows';

/** An object that already exists in the workspace, as the compiler needs to see it. */
export interface ExistingObject {
  readonly key: string;
  readonly labelSingular: string;
  readonly labelPlural: string;
  /** The field its records are named by. */
  readonly titleField?: string;
  readonly fields: readonly {
    key: string;
    label: string;
    type: string;
    /** Records need it; generated tests fill it in when they create one. */
    required?: boolean;
    options?: readonly { id: string; label: string }[];
    currency?: string;
    target?: string;
    /** The system works it out. */
    calculated?: boolean;
  }[];
  /** The status field of its flow, when it has one. */
  readonly statusField?: string;
  readonly flow?: {
    readonly states: readonly { key: string; label: string }[];
    readonly moves: readonly { event: string; label: string }[];
  };
}

/** What to do with a blueprint object: make a new one, or add to one that exists. */
export type Decision = { readonly action: 'create' } | { readonly action: 'reuse'; readonly object: string };

/** How names in the blueprint map to keys, for compiling scenarios and showing the result. */
export interface CompiledObject {
  readonly name: string;
  readonly key: string;
  readonly reused: boolean;
  readonly fields: readonly {
    name: string;
    key: string;
    type: string;
    required: boolean;
    options: readonly { id: string; label: string }[];
    currency?: string;
    target?: string;
    /** The system works it out. */
    calculated?: boolean;
    /** Filled by the system when nobody says: from a linked record, or with what it starts with. */
    copied?: boolean;
    parent?: boolean;
    byOthers?: boolean;
  }[];
  readonly titleField?: string;
  readonly statusField?: string;
  /** The state new records start in (known for flows this blueprint defines). */
  readonly start?: string;
  readonly states: readonly { name: string; key: string; locked?: boolean }[];
  readonly moves: readonly { name: string; event: string; from: string; to: string }[];
  /** Its records take some of what there is only so much of. */
  readonly limited?: true;
  /** It has no text to be named by, so a field was added for its name. */
  readonly nameless?: true;
  /** The object's rules, with field keys and move events (see rules.ts). */
  readonly rules: readonly CompiledRule[];
}

export interface Compiled {
  readonly title: string;
  readonly ops: readonly { op: 'upsertEntry'; entry: LayerEntry }[];
  readonly objects: readonly CompiledObject[];
  /** What could not be compiled. The change set is incomplete while there are any. */
  readonly problems: readonly string[];
}

const ns = 'custom';

/** What the compiler needs to know of the workspace besides its objects. */
export interface Workspace {
  /** The roles that workflows may tell or ask. */
  readonly roles?: readonly NamedRole[];
  /** Ids in use, for documents, reports and workflows to keep away from. */
  readonly taken?: ReadonlySet<string>;
}

/**
 * Compile a blueprint into a change set. Plain code, no model: the same blueprint and decisions
 * always give the same change set. New objects go in the workspace's own namespace; reused objects
 * get only the fields they lack.
 */
export function compileBlueprint(
  bp: Blueprint,
  existing: readonly ExistingObject[],
  decisions: Readonly<Record<string, Decision>> = {},
  workspace: Workspace = {},
): Compiled {
  const problems: string[] = [];
  const ops: { op: 'upsertEntry'; entry: LayerEntry }[] = [];
  const define = (id: string, type: ComponentType, props: Record<string, unknown>): void => {
    ops.push({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
  };
  const takenObjects = new Set(existing.map((o) => o.key));

  // Decide every object's key first, so relations can point at objects defined later.
  const plan = bp.objects.map((o) => {
    const d = decisions[o.name] ?? { action: 'create' };
    if (d.action === 'reuse') {
      const target = existing.find((e) => e.key === d.object);
      if (target) return { o, key: target.key, reused: target };
      problems.push(`${o.name}: the object to reuse (${d.object}) does not exist`);
    }
    let key = `${ns}.${keyOf(o.name) || 'object'}`;
    for (let i = 2; takenObjects.has(key); i++) key = `${ns}.${(keyOf(o.name) || 'object').slice(0, 36)}${String(i)}`;
    takenObjects.add(key);
    return { o, key, reused: undefined as ExistingObject | undefined };
  });

  const objectKeyFor = (name: string): string | undefined =>
    plan.find((p) => sameName(p.o.name, name) || sameName(p.o.plural, name))?.key ??
    existing.find((e) => sameName(e.labelSingular, name) || sameName(e.labelPlural, name) || e.key === name)?.key;

  // Rules may read fields of linked records, which may be compiled after them: a first pass (whose
  // output is dropped) learns every object's field keys, the same ones the real pass gives them.
  const known = new Map<string, readonly RuleField[]>();
  // A record's stage is a field rules may read too ("Matter.Status is not Closed").
  const status = (key: string | undefined, states: readonly { key: string; name: string }[]): RuleField[] =>
    key === undefined ? [] : [{ name: 'Status', key, type: 'status', options: states.map((x) => ({ id: x.key, label: x.name })) }];
  for (const e of existing)
    known.set(e.key, [
      ...e.fields
        .filter((f) => f.type !== 'status')
        .map((f) => ({
          name: f.label,
          key: f.key,
          type: f.type,
          options: f.options ?? [],
          ...(f.currency ? { currency: f.currency } : {}),
          ...(f.target ? { target: f.target } : {}),
        })),
      ...status(e.statusField, e.flow?.states.map((x) => ({ key: x.key, name: x.label })) ?? []),
    ]);
  for (const [i, { o, key, reused }] of plan.entries()) {
    const first = compileObject(
      o,
      i,
      key,
      reused,
      objectKeyFor,
      () => undefined,
      [],
      workspace.roles ?? [],
      () => undefined,
    );
    known.set(key, [...first.fields, ...status(first.statusField, first.states)]);
  }
  const linkedFieldsOf = (target: string): readonly RuleField[] | undefined => known.get(target);
  const objectNamed = (name: string): { key: string; fields: readonly RuleField[] } | undefined => {
    const hit = plan.find((x) => sameName(x.o.name, name) || sameName(x.o.plural, name));
    const key = hit?.key ?? existing.find((e) => sameName(e.labelSingular, name) || sameName(e.labelPlural, name) || e.key === name)?.key;
    const fields = key !== undefined ? known.get(key) : undefined;
    return key !== undefined && fields ? { key, fields } : undefined;
  };

  const objects: CompiledObject[] = [];
  for (const [i, { o, key, reused }] of plan.entries())
    objects.push(compileObject(o, i, key, reused, objectKeyFor, define, problems, workspace.roles ?? [], linkedFieldsOf, objectNamed));

  const setup = new Setup(named(bp, objects, existing), problems);
  for (const [i, o] of bp.objects.entries()) {
    const made = setup.byKey(objects[i]?.key);
    if (!made) continue;
    if (objects[i]?.nameless === true) nameByLink(o, made, setup, ops);
    if (o.limited !== undefined) {
      const capacity = objects[i]?.reused === true ? undefined : compileLimit(o.limited, made, setup);
      const entry = ops.find((x) => x.entry.id === `object:${made.key}`)?.entry;
      if (capacity && entry?.op === 'define') Object.assign(entry.props, { capacity });
      else if (objects[i]?.reused === true) setup.problem(`${o.name}, limited`, 'it exists already; its limit is set in the Builder');
    }
    for (const f of o.fields) {
      if (f.numbered !== undefined) numberRecords(f.numbered, made, f.name, setup, ops);
      if (f.startsWith !== undefined) startWith(f.startsWith, made, f.name, setup, ops);
      if (f.copiedFrom !== undefined) copyFrom(f.copiedFrom, made, f.name, setup, ops);
      if (f.calculated === undefined) continue;
      const field = setup.fieldNamed(made, f.name);
      const model = field?.calculated === true ? compileCalculation(f.calculated, made, field, setup) : undefined;
      if (model) define(model.id, 'model', { ...model.props });
    }
  }
  const id = freshIds(workspace.taken ?? new Set());
  for (const d of bp.documents ?? []) {
    const props = compileDocument(d, setup);
    if (props) define(id('document', `${props.object.split('.')[1] ?? ''} ${d.name}`), 'document', props);
  }
  for (const r of bp.reports ?? []) define(id('report', r.name), 'report', compileReport(r, setup));
  for (const w of bp.workflows ?? []) {
    const props = compileWorkflow(w, workspace.roles ?? [], setup);
    if (props) define(id('workflow', w.name), 'workflow', props);
  }

  const created = bp.objects.filter((o) => (decisions[o.name] ?? { action: 'create' }).action === 'create').map((o) => o.plural);
  const added = objects.filter((o) => o.reused).map((o) => o.name);
  const extras = [...(bp.documents ?? []), ...(bp.reports ?? []), ...(bp.workflows ?? [])].map((x) => x.name);
  const news = created.length > 0 ? created : added.length > 0 ? [] : extras;
  const title = [news.length > 0 ? `Add ${list(news)}` : '', added.length > 0 ? `extend ${list(added)}` : ''].filter(Boolean).join(', ');
  return { title: title.charAt(0).toUpperCase() + title.slice(1) || 'Composer change', ops, objects, problems };
}

/** Every object the blueprint may name: those it describes as they will be, then the workspace's others. */
function named(bp: Blueprint, objects: readonly CompiledObject[], existing: readonly ExistingObject[]): NamedObject[] {
  const stage = (key: string | undefined, states: readonly { key: string; name: string }[]): RuleField[] =>
    key === undefined ? [] : [{ name: 'Status', key, type: 'status', options: states.map((s) => ({ id: s.key, label: s.name })) }];
  return [
    ...objects.map((o, i): NamedObject => ({
      key: o.key,
      name: o.name,
      plural: bp.objects[i]?.plural ?? o.name,
      fields: [...o.fields.filter((f) => f.type !== 'status'), ...stage(o.statusField, o.states)],
      ...(o.titleField !== undefined ? { titleField: o.titleField } : {}),
      moves: o.moves,
    })),
    ...existing
      .filter((e) => !objects.some((o) => o.key === e.key))
      .map((e): NamedObject => ({
        key: e.key,
        name: e.labelSingular,
        plural: e.labelPlural,
        fields: [
          ...e.fields.filter((f) => f.type !== 'status').map(({ label, options = [], ...f }) => ({ ...f, name: label, options })),
          ...stage(e.statusField, e.flow?.states.map((s) => ({ key: s.key, name: s.label })) ?? []),
        ],
        ...(e.titleField !== undefined ? { titleField: e.titleField } : {}),
        moves: e.flow?.moves.map((m) => ({ name: m.label, event: m.event })) ?? [],
      })),
  ];
}

function change(ops: readonly { entry: LayerEntry }[], o: NamedObject, field: string, props: Readonly<Record<string, unknown>>): void {
  const entry = ops.find((x) => x.entry.id === `field:${o.key}.${field}`)?.entry;
  if (entry?.op === 'define') Object.assign(entry.props, props);
}

/** A record without a text of its own is called what it is about: an order line by its item, not by its order. */
function nameByLink(o: BlueprintObject, made: NamedObject, setup: Setup, ops: readonly { entry: LayerEntry }[]): void {
  const links = o.fields.filter((f) => f.type === 'relation').sort((a, b) => Number(a.partOf === true) - Number(b.partOf === true));
  for (const f of links) {
    const link = setup.fieldNamed(made, f.name);
    const title = setup.byKey(link?.target)?.titleField;
    if (link && title !== undefined && made.titleField !== undefined && link.target !== made.key) {
      change(ops, made, made.titleField, { fillFrom: `${link.key}.${title}`, hidden: true });
      return;
    }
  }
}

/** Lets a new field be filled from a linked record: the price of an order line from its item. */
function copyFrom(from: string, o: NamedObject, name: string, setup: Setup, ops: { op: 'upsertEntry'; entry: LayerEntry }[]): void {
  const where = `${o.name}, ${name}`;
  const field = setup.fieldNamed(o, name);
  const source = setup.field(o, from, where);
  if (!field || !source) return;
  if (!source.path.includes('.')) {
    setup.problem(where, `"${from}" is a field of the same record; write "Link.Field"`);
    return;
  }
  if (source.field.type !== field.type) {
    setup.problem(where, `"${from}" is another kind of field`);
    return;
  }
  change(ops, o, field.key, { fillFrom: source.path });
}

type Ops = readonly { entry: LayerEntry }[];

/** Lets the system number a text field, when a record is made or first enters a stage. */
function numberRecords(n: NonNullable<BlueprintField['numbered']>, o: NamedObject, name: string, setup: Setup, ops: Ops): void {
  const where = `${o.name}, ${name}`;
  const field = setup.fieldNamed(o, name);
  if (!field) return;
  const { when } = n;
  const stage = o.fields.find((f) => f.type === 'status')?.options.find((s) => sameName(s.label, when ?? ''))?.id;
  if (field.type !== 'text') setup.problem(where, 'only a text field can be numbered');
  else if (when !== undefined && stage === undefined) setup.problem(where, `"${when}" is not a stage of ${o.name}`);
  else {
    const sequence = sequenceSchema.safeParse({ pattern: n.pattern, on: stage ?? 'create' });
    if (sequence.success) change(ops, o, field.key, { sequence: sequence.data });
    else
      setup.problem(
        where,
        `"${n.pattern}" is not a pattern for numbers: ${sequence.error.issues[0]?.message ?? 'write one like "INV-{####}"'}`,
      );
  }
}

function startWith(v: string | number | boolean, o: NamedObject, name: string, setup: Setup, ops: Ops): void {
  const field = setup.fieldNamed(o, name);
  if (!field) return;
  if (field.type === 'date' && keyOf(String(v)) === 'today') {
    change(ops, o, field.key, { defaultValue: 'today' });
    return;
  }
  const made = literal(field, v, 'NULL');
  if ('error' in made) {
    setup.problem(`${o.name}, ${name}`, made.error);
    return;
  }
  const currency = field.currency ?? /"([A-Z]{3})"\)$/.exec(made.ok)?.[1];
  if (field.type === 'money' && currency === undefined) setup.problem(`${o.name}, ${name}`, 'say its currency, such as "500 KES"');
  else
    change(ops, o, field.key, {
      defaultValue:
        field.type === 'money'
          ? { amount: String(made.value), currency }
          : field.type === 'multiSelect'
            ? [String(made.value)]
            : field.type === 'decimal'
              ? String(made.value)
              : made.value,
    });
}

function list(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

function compileObject(
  o: BlueprintObject,
  position: number,
  key: string,
  reused: ExistingObject | undefined,
  objectKeyFor: (name: string) => string | undefined,
  define: (id: string, type: ComponentType, props: Record<string, unknown>) => void,
  problems: string[],
  roles: readonly NamedRole[],
  linkedFieldsOf: (target: string) => readonly RuleField[] | undefined,
  objectNamed: (name: string) => { key: string; fields: readonly RuleField[] } | undefined = () => undefined,
): CompiledObject {
  const fields: {
    name: string;
    key: string;
    type: string;
    required: boolean;
    options: { id: string; label: string }[];
    currency?: string;
    target?: string;
    calculated?: boolean;
    copied?: boolean;
    parent?: boolean;
    byOthers?: boolean;
  }[] = [];
  const takenFields = new Set(reused?.fields.map((f) => f.key) ?? []);
  // A reused object keeps its fields; blueprint fields with the same name are the same field.
  for (const f of reused?.fields ?? []) {
    fields.push({
      name: f.label,
      key: f.key,
      type: f.type,
      required: f.required === true,
      options: [...(f.options ?? [])],
      ...(f.currency ? { currency: f.currency } : {}),
      ...(f.target ? { target: f.target } : {}),
      ...(f.calculated ? { calculated: true } : {}),
    });
  }
  const seen = new Set<string>();
  for (const f of o.fields) {
    const k = keyOf(f.name);
    if (k === '') {
      problems.push(`${o.name}: "${f.name}" is not a usable field name`);
      continue;
    }
    if (seen.has(k)) {
      problems.push(`${o.name}: there are two fields named "${f.name}"`);
      continue;
    }
    seen.add(k);
    if (reused?.fields.some((x) => sameName(x.label, f.name) || x.key === k)) continue;
    let fieldKey = k;
    for (let i = 2; takenFields.has(fieldKey) || fieldKey === 'status'; i++) fieldKey = `${k.slice(0, 37)}${String(i)}`;
    takenFields.add(fieldKey);
    const options = (f.options ?? []).map((label, i) => ({ id: keyOf(label) || `option${String(i + 1)}`, label }));
    let target: string | undefined;
    if (f.type === 'relation') {
      target = f.linksTo !== undefined ? objectKeyFor(f.linksTo) : undefined;
      if (!target) {
        problems.push(
          `${o.name}: "${f.name}" links to ${f.linksTo ? `"${f.linksTo}", which is not in the blueprint or the workspace` : 'nothing; say which object'}`,
        );
        continue;
      }
    }
    if ((f.type === 'select' || f.type === 'multiSelect') && options.length === 0) problems.push(`${o.name}: "${f.name}" needs choices`);
    // Records an object already has would lack a new required field, and could no longer be saved.
    const required = f.required === true && f.calculated === undefined && f.numbered === undefined && reused === undefined;
    fields.push({
      name: f.name,
      key: fieldKey,
      type: f.type,
      required,
      options,
      ...(f.currency ? { currency: f.currency } : {}),
      ...(target ? { target } : {}),
      ...(f.calculated ? { calculated: true } : {}),
      ...(f.copiedFrom !== undefined || f.startsWith !== undefined ? { copied: true } : {}),
      ...(target && f.partOf === true ? { parent: true } : {}),
    });
    define(`field:${key}.${fieldKey}`, 'field', {
      object: key,
      key: fieldKey,
      type: f.type,
      label: f.name,
      ...(f.description ? { description: f.description } : {}),
      ...(required ? { required: true } : {}),
      ...(options.length > 0 ? { options } : {}),
      ...(target ? { target } : {}),
      ...(target && f.partOf === true ? { parent: true, ...(f.opensWhenLocked === true ? { lockWithParent: false } : {}) } : {}),
      ...(f.opensWhenLocked === true && f.partOf !== true ? { editableWhenLocked: true } : {}),
      ...(f.unique === true && f.calculated === undefined ? { unique: true } : {}),
      ...(f.remindDaysBefore !== undefined && (f.type === 'date' || f.type === 'datetime') ? { remind: f.remindDaysBefore } : {}),
      ...(f.type === 'money' && f.currency ? { currency: f.currency } : {}),
    });
  }

  // What sums make, and what is worked out from that in turn.
  for (let grew = true; grew;) {
    grew = false;
    for (const f of o.fields) {
      const made = fields.find((x) => sameName(x.name, f.name) && x.calculated === true && x.byOthers !== true);
      const reads = [...(f.calculated?.formula.matchAll(/\[([^\]]+)\]/g) ?? [])].map((m) => m[1] ?? '');
      if (
        !made ||
        !((f.calculated?.sums ?? []).length > 0 || fields.some((x) => x.byOthers === true && reads.some((n) => sameName(n, x.name))))
      )
        continue;
      made.byOthers = true;
      grew = true;
    }
  }

  // Every record needs a name: the first text field, or one added for it.
  let titleField = reused ? reused.titleField : fields.find((f) => f.type === 'text')?.key;
  const nameless = !reused && titleField === undefined;
  if (nameless) {
    titleField = takenFields.has('name') ? 'recordName' : 'name';
    // Added for a title only; the blueprint's scenarios do not know it, so it must not be required.
    fields.unshift({ name: 'Name', key: titleField, type: 'text', required: false, options: [] });
    define(`field:${key}.${titleField}`, 'field', { object: key, key: titleField, type: 'text', label: 'Name' });
  }
  if (!reused) {
    define(`object:${key}`, 'object', {
      key,
      labelSingular: o.name,
      labelPlural: o.plural,
      ...(o.description ? { description: o.description } : {}),
      ...(o.icon ? { icon: o.icon } : {}),
      ...(o.listed === true ? { listed: true } : {}),
      sidebar: { ...(o.sidebarGroup ? { group: o.sidebarGroup } : {}), position },
      ...(titleField ? { titleField } : {}),
    });
  }

  // The status flow: a status field, the flow, and a board view by stage.
  const states: { name: string; key: string; locked?: boolean }[] = [];
  const moves: { name: string; event: string; from: string; to: string }[] = [];
  let ruleSet: ReturnType<typeof compileRules> | undefined;
  let statusField = reused?.statusField;
  let startKey: string | undefined;
  if (reused?.flow) {
    states.push(...reused.flow.states.map((s) => ({ name: s.label, key: s.key })));
    moves.push(...reused.flow.moves.map((m) => ({ name: m.label, event: m.event, from: '', to: '' })));
  }
  if (o.statusFlow && reused?.flow) {
    problems.push(`${o.name}: it already has a status flow; the blueprint's flow was left out`);
  } else if (o.statusFlow) {
    const flow = o.statusFlow;
    statusField = takenFields.has('status') ? 'stage' : 'status';
    for (const s of flow.states) {
      const k = keyOf(s.name, 60);
      if (k === '' || states.some((x) => x.key === k)) problems.push(`${o.name}: state "${s.name}" is empty or named twice`);
      else states.push({ name: s.name, key: k, ...(s.locked === true ? { locked: true } : {}) });
    }
    const stateKey = (name: string): string | undefined => states.find((s) => sameName(s.name, name))?.key;
    const start = stateKey(flow.start);
    startKey = start;
    if (!start) problems.push(`${o.name}: the flow starts in "${flow.start}", which is not one of its states`);
    const on: Record<string, Record<string, { target: string; label: string; guard?: string; roles?: string[] }>> = {};
    for (const m of flow.moves) {
      const from = stateKey(m.from);
      const to = stateKey(m.to);
      const event = keyOf(m.name, 60);
      if (!from || !to) {
        problems.push(`${o.name}: move "${m.name}" goes from "${m.from}" to "${m.to}", which are not both states`);
        continue;
      }
      if (event === '') {
        problems.push(`${o.name}: "${m.name}" is not a usable move name`);
        continue;
      }
      const may = rolesNamed(m.roles ?? [], roles, (what) => problems.push(`${o.name}, ${m.name}: ${what}`));
      on[from] = { ...on[from], [event]: { target: to, label: m.name, ...(may.length > 0 ? { roles: may } : {}) } };
      moves.push({ name: m.name, event, from, to });
    }
    // Rules may read the record's own stage too ("when Status is not Cancelled").
    const ownStatus = statusField
      ? [{ name: 'Status', key: statusField, type: 'status', options: states.map((x) => ({ id: x.key, label: x.name })) }]
      : [];
    ruleSet = compileRules(o.name, o.rules ?? [], [...fields, ...ownStatus], moves, problems, linkedFieldsOf, objectNamed);
    for (const [event, model] of ruleSet.byMove) {
      const guarded = moves.filter((x) => x.event === event);
      const id = `model:${key}.${event}Rules`;
      for (const { from } of guarded) {
        const move = on[from]?.[event];
        if (move) on[from] = { ...on[from], [event]: { ...move, guard: id } };
      }
      const [first] = guarded;
      if (first)
        define(id, 'model', {
          name: `Before ${first.name}`,
          object: key,
          purpose: 'validation',
          on: 'manual',
          elements: model.elements,
          ...(model.aggregates ? { aggregates: model.aggregates } : {}),
          ...(model.days ? { days: model.days } : {}),
        });
    }
    const finals = new Set(flow.states.filter((s) => s.final === true).map((s) => keyOf(s.name, 60)));
    if (start) {
      const reached = new Set([start]);
      for (let grew = true; grew;) {
        grew = false;
        for (const m of moves) if (reached.has(m.from) && !reached.has(m.to)) grew = reached.add(m.to).size > 0;
      }
      for (const st of states) if (!reached.has(st.key)) problems.push(`${o.name}: no moves lead to "${st.name}" from "${flow.start}"`);
    }
    for (const f of finals)
      if (on[f]) problems.push(`${o.name}: final state "${states.find((s) => s.key === f)?.name ?? f}" has moves out of it`);
    if (start) {
      define(`field:${key}.${statusField}`, 'field', { object: key, key: statusField, type: 'status', label: 'Status' });
      define(`flow:${key}.${keyOf(flow.name) || 'stages'}`, 'flow', {
        object: key,
        field: statusField,
        name: flow.name,
        initial: start,
        states: Object.fromEntries(
          states.map((s) => [
            s.key,
            {
              label: s.name,
              ...(finals.has(s.key) ? { type: 'final' } : {}),
              ...(s.locked === true ? { lock: true } : {}),
              ...(on[s.key] ? { on: on[s.key] } : {}),
            },
          ]),
        ),
      });
      define(`view:${key}.board`, 'view', {
        object: key,
        name: `${o.plural} by status`,
        kind: 'kanban',
        groupBy: statusField,
        elements: fields.slice(0, 5).map((f, i) => ({ id: f.key, field: f.key, position: i })),
      });
    }
  }
  // Rules of an object without its own flow here can only be checked on save.
  ruleSet ??= compileRules(o.name, o.rules ?? [], fields, [], problems, linkedFieldsOf, objectNamed);
  if (ruleSet.save)
    define(`model:${key}.saveRules`, 'model', {
      name: `${o.name} rules`,
      object: key,
      purpose: 'validation',
      on: 'save',
      elements: ruleSet.save.elements,
      ...(ruleSet.save.aggregates ? { aggregates: ruleSet.save.aggregates } : {}),
      ...(ruleSet.save.days ? { days: ruleSet.save.days } : {}),
      ...(ruleSet.save.alwaysHold ? { alwaysHold: ruleSet.save.alwaysHold } : {}),
    });
  return {
    name: o.name,
    key,
    reused: reused !== undefined,
    fields,
    rules: ruleSet.compiled,
    ...(titleField !== undefined ? { titleField } : {}),
    ...(nameless ? { nameless: true } : {}),
    ...(o.limited !== undefined ? { limited: true } : {}),
    ...(statusField ? { statusField } : {}),
    ...(startKey ? { start: startKey } : {}),
    states,
    moves,
  };
}
