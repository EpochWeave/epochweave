import {
  sameName,
  type Blueprint,
  type BlueprintStep,
  type Compiled,
  type CompiledCondition,
  type CompiledObject,
} from '@ew/composer/blueprint';
import type { ScenarioInput, ScenarioStep } from '@ew/shared/contracts';
import { refusingRule } from './refusing-rule';

type Field = CompiledObject['fields'][number];
type Value = string | number | boolean | readonly string[];
type Refusable = Extract<ScenarioStep, { do: 'expectRefused' }>['step'];
/** As much of a refusal's words as a test looks for. */
const MOST_WORDS = 200;

/** A field value written the way people write it, as the API takes it. */
function toValue(f: Field, v: Value, problems: string[], where: string, currency = 'XTS'): unknown {
  switch (f.type) {
    case 'select':
    case 'status': {
      const hit = f.options.find((o) => sameName(o.label, String(v)) || o.id === v);
      if (!hit) problems.push(`${where}: "${String(v)}" is not one of the choices of ${f.name}`);
      return hit?.id ?? v;
    }
    case 'multiSelect': {
      const list: readonly string[] = typeof v === 'object' ? v : [String(v)];
      return list.map((x) => f.options.find((o) => sameName(o.label, x) || o.id === x)?.id ?? x);
    }
    case 'relation':
      return { $ref: String(v) };
    case 'money': {
      // A bare number: the field's currency, else the blueprint's one currency (see testCurrency).
      if (typeof v === 'number') return { amount: String(v), currency: f.currency ?? currency };
      const m = /^\s*(-?[\d,]+(?:\.\d+)?)\s*([A-Za-z]{3})?\s*$/.exec(String(v));
      if (!m) {
        problems.push(`${where}: "${String(v)}" is not an amount of money`);
        return v;
      }
      return { amount: (m[1] ?? '').replace(/,/g, ''), currency: (m[2] ?? f.currency ?? currency).toUpperCase() };
    }
    case 'decimal':
      return String(v);
    case 'integer':
      return typeof v === 'number' ? v : Number(v);
    case 'datetime': {
      const at = dateTime(String(v));
      if (at === undefined) problems.push(`${where}: "${String(v)}" is not a date and time, such as 2027-03-01T09:00:00Z`);
      return at ?? v;
    }
    default:
      return v;
  }
}

/**
 * A date and time as written by people or a model ("2027-03-01 09:00", "2027-03-01T09:00:00+03:00"),
 * as one ISO instant. Without a zone it is read as UTC. Undefined when it is not one.
 */
function dateTime(v: string): string | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(v.trim());
  if (!m) return undefined;
  const zone =
    m[5] === undefined ? 'Z' : m[5].toUpperCase() === 'Z' ? 'Z' : m[5].includes(':') ? m[5] : `${m[5].slice(0, 3)}:${m[5].slice(3)}`;
  const at = new Date(`${m[1] ?? ''}T${m[2] ?? ''}:${m[3] ?? ''}:${m[4] ?? '00'}${zone}`);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}

/**
 * Translate the blueprint's scenarios, written with names, into scenario tests with keys. Anything
 * that does not match the compiled metadata is reported, not guessed.
 */
export function compileScenarios(bp: Blueprint, compiled: Compiled): { scenarios: ScenarioInput[]; problems: string[] } {
  const problems: string[] = [];
  const scenarios: ScenarioInput[] = [];
  const currency = testCurrency(bp);
  /** The status is named as "Status", "Stage", the flow's name ("Lease stages") or "<object> status". */
  const isStatus = (o: CompiledObject, name: string): boolean => {
    const flow = bp.objects.find((x) => sameName(x.name, o.name))?.statusFlow?.name;
    return (
      name === o.statusField ||
      ['status', 'stage', 'stages', `${o.name} status`, `${o.name} stage`, `${o.name} stages`].some((n) => sameName(n, name)) ||
      (flow !== undefined && sameName(flow, name))
    );
  };
  for (const s of bp.scenarios) {
    const kinds = new Map<string, CompiledObject>();
    const steps: ScenarioStep[] = [];
    const objectOf = (name: string): CompiledObject | undefined => compiled.objects.find((o) => sameName(o.name, name) || o.key === name);
    const values = (o: CompiledObject, vs: Readonly<Record<string, Value>> | undefined, where: string): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(vs ?? {})) {
        const f = o.fields.find((x) => sameName(x.name, k) || x.key === k);
        if (!f) problems.push(`${where}: ${o.name} has no field "${k}"`);
        else out[f.key] = toValue(f, v, problems, where, currency);
      }
      return out;
    };
    const step = (b: BlueprintStep, where: string): ScenarioStep | undefined => {
      const refused = (o: CompiledObject, step: Refusable, because: string | undefined): ScenarioStep => {
        const rule = because === undefined ? undefined : refusingRule(bp, o.name, because)?.rule;
        return { do: 'expectRefused', step, ...(rule ? { because: rule.message.slice(0, MOST_WORDS) } : {}) };
      };
      if (b.do === 'create' || b.do === 'cannotCreate') {
        const o = objectOf(b.object);
        if (!o) {
          problems.push(`${where}: there is no object "${b.object}"`);
          return undefined;
        }
        kinds.set(b.as, o);
        const create = { do: 'create' as const, object: o.key, as: b.as, values: values(o, b.values, where) };
        return b.do === 'create' ? create : refused(o, create, b.because);
      }
      const o = kinds.get(b.record);
      if (!o) {
        problems.push(`${where}: "${b.record}" was not created earlier in the scenario`);
        return undefined;
      }
      if (b.do === 'update' || b.do === 'cannotUpdate') {
        const update = { do: 'update' as const, record: b.record, values: values(o, b.values, where) };
        return b.do === 'update' ? update : refused(o, update, b.because);
      }
      if (b.do === 'move' || b.do === 'cannotMove') {
        const m = o.moves.find((x) => sameName(x.name, b.move) || x.event === b.move);
        if (!m || o.statusField === undefined) {
          problems.push(`${where}: ${o.name} has no move "${b.move}"`);
          return undefined;
        }
        const t = { do: 'transition' as const, record: b.record, event: m.event, field: o.statusField };
        return b.do === 'move' ? t : refused(o, t, b.because);
      }
      // The status by any of its names, or, in any language, an unknown field whose expected value
      // is a state of the object's flow ("Hali ya mkataba" is "Imesainiwa").
      const unknownField = !o.fields.some((x) => sameName(x.name, b.field) || x.key === b.field);
      const aState = o.states.some((x) => sameName(x.name, String(b.equals)) || x.key === b.equals);
      if (o.statusField !== undefined && (isStatus(o, b.field) || (unknownField && aState))) {
        const st = o.states.find((x) => sameName(x.name, String(b.equals)) || x.key === b.equals);
        if (!st) problems.push(`${where}: "${String(b.equals)}" is not a state of ${o.name}`);
        return { do: 'expect', record: b.record, field: o.statusField, equals: st?.key ?? b.equals };
      }
      const f = o.fields.find((x) => sameName(x.name, b.field) || x.key === b.field);
      if (!f) {
        problems.push(`${where}: ${o.name} has no field "${b.field}"`);
        return undefined;
      }
      return { do: 'expect', record: b.record, field: f.key, equals: toValue(f, b.equals, problems, where, currency) };
    };
    s.steps.forEach((b, i) => {
      const r = step(b, `Scenario "${s.name}", step ${String(i + 1)}`);
      if (r) steps.push(r);
    });
    if (steps.length > 0) scenarios.push({ name: s.name, origin: 'blueprint', steps });
  }
  return { scenarios, problems };
}

/** A valid value for a field, for generated tests. */
function sample(f: Field): unknown {
  switch (f.type) {
    case 'longText':
    case 'text':
      return 'Example';
    case 'email':
      return 'someone@example.com';
    case 'phone':
      return '+254 700 000000';
    case 'url':
      return 'https://example.com';
    case 'integer':
      return 1;
    case 'decimal':
      return '1.5';
    // XTS is the ISO currency code reserved for tests.
    case 'money':
      return { amount: '100', currency: f.currency ?? 'XTS' };
    case 'boolean':
      return true;
    case 'date':
      return '2027-01-01';
    case 'datetime':
      return '2027-01-01T09:00:00Z';
    case 'select':
      return f.options[0]?.id;
    case 'multiSelect':
      return f.options[0] ? [f.options[0].id] : [];
    default:
      return undefined;
  }
}

/**
 * Tests that follow from the metadata itself: a record can be created with its required fields,
 * each required field is enforced, and every state of a status flow can be reached by its moves.
 */
export function generatedScenarios(compiled: Compiled): ScenarioInput[] {
  const out: ScenarioInput[] = [];
  for (const o of compiled.objects.filter((x) => !x.reused)) {
    const full = prepare(compiled, o.key);
    // A required link to an object that does not exist, or a cycle of required links: no record
    // of this object can be created first, so there is nothing to test here.
    if (full === undefined) continue;
    const a = article(o.name);
    out.push({
      name: `${a} ${o.name.toLowerCase()} can be created with its required fields`,
      origin: 'generated',
      steps: [...full.steps, { do: 'create', object: o.key, as: 'record', values: full.values }],
    });
    for (const f of o.fields.filter((x) => x.required && x.copied !== true && x.type !== 'status')) {
      const without = prepare(compiled, o.key, f.key);
      if (without === undefined) continue;
      out.push({
        name: `${a} ${o.name.toLowerCase()} needs ${f.name.toLowerCase()}`,
        origin: 'generated',
        steps: [
          ...without.steps,
          { do: 'expectRefused', step: { do: 'create', object: o.key, as: 'record', values: without.values }, because: 'required' },
        ],
      });
    }
    if (o.statusField === undefined || o.start === undefined) continue;
    // Shortest path to every state, by moves a test can make: before a guarded move the record gets
    // values that pass its rules; a move whose rules no simple values pass is not tried.
    const created = filledOnCreate(o);
    const passable = (event: string): boolean => {
      const conds = moveConditions(o, event);
      const keys = new Set([...created, ...conds.flatMap(fieldsOf)]);
      return (
        conds.every((c) => c.is !== 'empty' || !created.has(c.field)) &&
        solve(o, [...keys], [...saveConditions(o, keys), ...conds]) !== undefined
      );
    };
    const paths = new Map<string, string[]>([[o.start, []]]);
    const queue = [o.start];
    while (queue.length > 0) {
      const at = queue.shift() ?? '';
      for (const m of o.moves.filter((x) => x.from === at)) {
        if (paths.has(m.to) || !passable(m.event)) continue;
        paths.set(m.to, [...(paths.get(at) ?? []), m.event]);
        queue.push(m.to);
      }
    }
    const field = o.statusField;
    for (const st of o.states) {
      const path = paths.get(st.key);
      // Unreachable states are reported by the compiler.
      if (path === undefined || path.length === 0) continue;
      const names = { next: 100 };
      const steps: ScenarioStep[] = [...full.steps, { do: 'create', object: o.key, as: 'record', values: full.values }];
      const keys = new Set(created);
      let ok = true;
      let stage = o.start;
      for (const event of path) {
        const conds = moveConditions(o, event);
        const needed = conds.flatMap(fieldsOf).filter((k) => !keys.has(k));
        if (conds.length > 0) {
          for (const k of needed) keys.add(k);
          const values = solve(o, [...keys], [...saveConditions(o, keys), ...conds]);
          const linked = fillValues(
            compiled,
            o,
            needed.filter((k) => fieldOf(o, k)?.type === 'relation'),
            names,
          );
          const locked = o.states.some((x) => x.key === stage && x.locked === true);
          if (values === undefined || linked === undefined || locked) {
            ok = false;
            break;
          }
          steps.push(...linked.steps, { do: 'update', record: 'record', values: { ...values, ...linked.values } });
        }
        steps.push({ do: 'transition', record: 'record', event, field });
        stage = o.moves.find((m) => m.event === event && m.from === stage)?.to ?? stage;
      }
      if (!ok) continue;
      out.push({
        name: `${a} ${o.name.toLowerCase()} can reach "${st.name}"`,
        origin: 'generated',
        steps: [...steps, { do: 'expect', record: 'record', field, equals: st.key }],
      });
    }
  }
  return out;
}

/**
 * The values of a new record of an object with every required field filled in (but `skip`), and
 * the steps that first create the records its required links point to, themselves with their
 * required fields and links, depth first. Undefined when that cannot be done: a link to an object
 * that does not exist, or a cycle of required links.
 */
function prepare(
  compiled: Compiled,
  key: string,
  skip?: string,
  trail: readonly string[] = [],
  names = { next: 1 },
): { steps: ScenarioStep[]; values: Record<string, unknown> } | undefined {
  const o = compiled.objects.find((x) => x.key === key);
  if (!o || trail.includes(key) || o.limited === true || readsLinked(o)) return undefined;
  const keys = new Set([...filledOnCreate(o)].filter((k) => k !== skip));
  const values = solve(o, [...keys], saveConditions(o, keys));
  const linked = fillValues(
    compiled,
    o,
    [...keys].filter((k) => fieldOf(o, k)?.type === 'relation'),
    names,
    [...trail, key],
  );
  if (values === undefined || linked === undefined) return undefined;
  return { steps: linked.steps, values: { ...values, ...linked.values } };
}

/** Records for an object's link fields, created first (see prepare). */
function fillValues(
  compiled: Compiled,
  o: CompiledObject,
  keys: readonly string[],
  names: { next: number },
  trail: readonly string[] = [o.key],
): { steps: ScenarioStep[]; values: Record<string, unknown> } | undefined {
  const steps: ScenarioStep[] = [];
  const values: Record<string, unknown> = {};
  for (const k of keys) {
    const f = fieldOf(o, k);
    if (f?.type !== 'relation' || f.target === undefined) return undefined;
    const linked = prepare(compiled, f.target, undefined, trail, names);
    if (linked === undefined) return undefined;
    const as = `linked${String(names.next++)}`;
    steps.push(...linked.steps, { do: 'create', object: f.target, as, values: linked.values });
    values[k] = { $ref: as };
  }
  return { steps, values };
}

function fieldOf(o: CompiledObject, key: string): Field | undefined {
  return o.fields.find((f) => f.key === key);
}

function fieldsOf(c: CompiledCondition): string[] {
  return c.is === 'empty' ? [] : [c.field, ...(c.otherField !== undefined ? [c.otherField] : [])];
}

/** Whether the object's rules read what cannot simply be typed: linked or other records, or a calculated field. */
function readsLinked(o: CompiledObject): boolean {
  const given = (path: string | undefined): boolean => path === undefined || (!path.includes('.') && fieldOf(o, path)?.calculated !== true);
  return o.rules.some((r) =>
    [...r.conditions, ...(r.when ?? [])].some((c) => c.aggregate === true || !given(c.field) || !given(c.otherField)),
  );
}

/** The fields a generated record fills on creation: required ones, and those a save rule wants filled. */
function filledOnCreate(o: CompiledObject): Set<string> {
  const keys = new Set(o.fields.filter((f) => f.required && f.type !== 'status').map((f) => f.key));
  for (const r of o.rules) if (r.move === undefined) for (const c of r.conditions) if (c.is === 'filled') keys.add(c.field);
  return keys;
}

/** Save conditions that apply when these fields are filled: on save, a comparison waits for its fields. */
function saveConditions(o: CompiledObject, filled: ReadonlySet<string>): CompiledCondition[] {
  return o.rules
    .filter((r) => r.move === undefined)
    .flatMap((r) => r.conditions)
    .filter((c) => c.is === 'filled' || c.is === 'empty' || [c.field, c.otherField].every((k) => k === undefined || filled.has(k)));
}

function moveConditions(o: CompiledObject, event: string): CompiledCondition[] {
  return o.rules.filter((r) => r.move === event).flatMap((r) => r.conditions);
}

const DAY = 86_400_000;

/** A comparable number for an ordered value: numbers and amounts as they are, dates in days, times in ms. */
function ord(f: Field, v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  switch (f.type) {
    case 'integer':
    case 'decimal':
      return Number(v);
    case 'money':
      return typeof v === 'object' ? Number((v as { amount: unknown }).amount) : Number(v);
    case 'date':
      return typeof v === 'string' ? Date.parse(`${v}T00:00:00Z`) / DAY : undefined;
    case 'datetime':
      return typeof v === 'string' ? Date.parse(v) : undefined;
    default:
      return undefined;
  }
}

function unord(f: Field, n: number, currency?: string): unknown {
  switch (f.type) {
    case 'integer':
      return Math.round(n);
    case 'decimal':
      return String(n);
    case 'money':
      return { amount: String(n), currency: f.currency ?? currency ?? 'XTS' };
    case 'date':
      return new Date(n * DAY).toISOString().slice(0, 10);
    default:
      return new Date(n).toISOString();
  }
}

function holds(is: CompiledCondition['is'], a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number')
    return is === 'equal'
      ? a === b
      : is === 'notEqual'
        ? a !== b
        : is === 'greater'
          ? a > b
          : is === 'greaterOrEqual'
            ? a >= b
            : is === 'less'
              ? a < b
              : a <= b;
  const same = JSON.stringify(a) === JSON.stringify(b);
  return is === 'equal' ? same : is === 'notEqual' ? !same : false;
}

/**
 * Sample values for the non-link fields in `keys` that satisfy the conditions: each field starts
 * from its sample and moves inside the bounds its comparisons with constants set; fields compared
 * with each other get values that pass. Undefined when simple values cannot pass them.
 */
function solve(o: CompiledObject, keys: readonly string[], conds: readonly CompiledCondition[]): Record<string, unknown> | undefined {
  const values: Record<string, unknown> = {};
  for (const k of keys) {
    const f = fieldOf(o, k);
    if (f !== undefined && f.type !== 'relation' && f.type !== 'status') values[k] = sample(f);
  }
  const filled = new Set(keys);
  for (const c of conds) if (c.is === 'empty' && filled.has(c.field)) return undefined;
  // Two links that must be the same record: separate sample records cannot be.
  if (conds.some((c) => c.is === 'equal' && c.otherField !== undefined && fieldOf(o, c.field)?.type === 'relation')) return undefined;
  // Money without a fixed currency takes the currency its rules name, so amounts can be compared.
  const hint = new Map<string, string>();
  for (const c of conds) if (c.currency !== undefined) hint.set(c.field, c.currency);
  for (const k of Object.keys(values)) {
    const f = fieldOf(o, k);
    const cur = conds.find((c) => c.field === k && c.currency !== undefined)?.currency;
    if (f?.type === 'money' && f.currency === undefined && cur !== undefined) values[k] = { ...(values[k] as object), currency: cur };
  }
  // Constants first, one field at a time.
  for (const k of Object.keys(values)) {
    const f = fieldOf(o, k);
    if (!f) continue;
    const mine = conds.filter(
      (c) => c.field === k && c.otherField === undefined && c.value !== undefined && c.is !== 'filled' && c.is !== 'empty',
    );
    const eq = mine.find((c) => c.is === 'equal');
    const step = f.type === 'datetime' ? 60_000 : 1;
    if (eq) values[k] = ord(f, eq.value) !== undefined ? unord(f, ord(f, eq.value) ?? 0, hint.get(f.key)) : eq.value;
    else if (ord(f, values[k]) !== undefined) {
      let n = ord(f, values[k]) ?? 0;
      for (const c of mine) {
        const v = ord(f, c.value) ?? 0;
        if (c.is === 'greater' && !(n > v)) n = v + step;
        if (c.is === 'greaterOrEqual' && !(n >= v)) n = v;
        if (c.is === 'less' && !(n < v)) n = v - step;
        if (c.is === 'lessOrEqual' && !(n <= v)) n = v;
        if (c.is === 'notEqual' && n === v) n = v + step;
      }
      values[k] = unord(f, n, hint.get(f.key));
    } else {
      for (const c of mine)
        if (c.is === 'notEqual' && JSON.stringify(values[k]) === JSON.stringify(c.value))
          values[k] =
            f.type === 'select'
              ? f.options.find((x) => x.id !== c.value)?.id
              : f.type === 'boolean'
                ? !(c.value as boolean)
                : `${String(values[k])} 2`;
    }
  }
  // Then fields compared with fields: the left one is set from the right one.
  for (const c of conds) {
    if (c.otherField === undefined || !(c.field in values) || !(c.otherField in values)) continue;
    const f = fieldOf(o, c.field);
    if (!f) return undefined;
    const r = ord(f, values[c.otherField]);
    if (r === undefined) {
      if (c.is === 'equal') values[c.field] = values[c.otherField];
      continue;
    }
    const step = f.type === 'datetime' ? 60_000 : 1;
    const l = ord(f, values[c.field]) ?? 0;
    if (!holds(c.is, l, r))
      values[c.field] = unord(
        f,
        c.is === 'greater' ? r + step : c.is === 'less' ? r - step : c.is === 'notEqual' ? r + step : r,
        hint.get(f.key),
      );
  }
  // Everything must hold now, or these values cannot be found this simply.
  for (const c of conds) {
    if (c.is === 'filled') {
      if (!filled.has(c.field)) return undefined;
      continue;
    }
    if (c.is === 'empty' || !(c.field in values)) continue;
    const f = fieldOf(o, c.field);
    if (!f) return undefined;
    const right = c.otherField !== undefined ? values[c.otherField] : c.value;
    if (c.otherField !== undefined && !(c.otherField in values)) continue;
    const a = ord(f, values[c.field]);
    const b = c.otherField !== undefined ? ord(f, right) : ord(f, right);
    if (!(a !== undefined && b !== undefined ? holds(c.is, a, b) : holds(c.is, values[c.field], right))) return undefined;
  }
  return values;
}

/** "An" before a vowel sound as written, else "A": "An assignment", "A lease". */
function article(name: string): string {
  return /^[aeiou]/i.test(name.trim()) ? 'An' : 'A';
}

/**
 * The currency for money written without one in a scenario: the blueprint's only currency (on its
 * fields or in its scenarios), else XTS, the ISO code reserved for tests. Scenarios compare amounts
 * written the same way, so any one currency serves.
 */
function testCurrency(bp: Blueprint): string {
  const seen = new Set<string>();
  for (const o of bp.objects) for (const f of o.fields) if (f.currency !== undefined) seen.add(f.currency);
  const scan = (v: unknown): void => {
    if (typeof v === 'string') {
      const m = /^\s*-?[\d,]+(?:\.\d+)?\s*([A-Za-z]{3})\s*$/.exec(v);
      if (m?.[1] !== undefined) seen.add(m[1].toUpperCase());
    }
  };
  for (const o of bp.objects) for (const r of o.rules ?? []) for (const c of [...r.conditions, ...(r.when ?? [])]) scan(c.value);
  for (const sc of bp.scenarios)
    for (const st of sc.steps) {
      if ('values' in st) for (const v of Object.values(st.values ?? {})) scan(v);
      if (st.do === 'check') scan(st.equals);
    }
  return seen.size === 1 ? ([...seen][0] ?? 'XTS') : 'XTS';
}
