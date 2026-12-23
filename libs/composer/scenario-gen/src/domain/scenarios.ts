import { sameName, type Blueprint, type BlueprintStep, type Compiled, type CompiledObject } from '@ew/composer/blueprint';
import type { ScenarioInput, ScenarioStep } from '@ew/shared/contracts';

type Field = CompiledObject['fields'][number];
type Value = string | number | boolean | readonly string[];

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
      if (b.do === 'create' || b.do === 'cannotCreate') {
        const o = objectOf(b.object);
        if (!o) {
          problems.push(`${where}: there is no object "${b.object}"`);
          return undefined;
        }
        kinds.set(b.as, o);
        const create = { do: 'create' as const, object: o.key, as: b.as, values: values(o, b.values, where) };
        return b.do === 'create' ? create : { do: 'expectRefused', step: create };
      }
      const o = kinds.get(b.record);
      if (!o) {
        problems.push(`${where}: "${b.record}" was not created earlier in the scenario`);
        return undefined;
      }
      if (b.do === 'update') return { do: 'update', record: b.record, values: values(o, b.values, where) };
      if (b.do === 'move' || b.do === 'cannotMove') {
        const m = o.moves.find((x) => sameName(x.name, b.move) || x.event === b.move);
        if (!m || o.statusField === undefined) {
          problems.push(`${where}: ${o.name} has no move "${b.move}"`);
          return undefined;
        }
        const t = { do: 'transition' as const, record: b.record, event: m.event, field: o.statusField };
        return b.do === 'move' ? t : { do: 'expectRefused', step: t };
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
    for (const f of o.fields.filter((x) => x.required && x.type !== 'status')) {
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
    // Shortest path to every state, by moves.
    const paths = new Map<string, string[]>([[o.start, []]]);
    const queue = [o.start];
    while (queue.length > 0) {
      const at = queue.shift() ?? '';
      for (const m of o.moves.filter((x) => x.from === at)) {
        if (paths.has(m.to)) continue;
        paths.set(m.to, [...(paths.get(at) ?? []), m.event]);
        queue.push(m.to);
      }
    }
    const field = o.statusField;
    for (const st of o.states) {
      const path = paths.get(st.key);
      // Unreachable states are reported by the compiler.
      if (path === undefined || path.length === 0) continue;
      out.push({
        name: `A ${o.name.toLowerCase()} can reach "${st.name}"`,
        origin: 'generated',
        steps: [
          ...full.steps,
          { do: 'create', object: o.key, as: 'record', values: full.values },
          ...path.map((event): ScenarioStep => ({ do: 'transition', record: 'record', event, field })),
          { do: 'expect', record: 'record', field, equals: st.key },
        ],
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
  if (!o || trail.includes(key)) return undefined;
  const steps: ScenarioStep[] = [];
  const values: Record<string, unknown> = {};
  for (const f of o.fields) {
    if (!f.required || f.key === skip || f.type === 'status') continue;
    if (f.type !== 'relation') {
      values[f.key] = sample(f);
      continue;
    }
    if (f.target === undefined) return undefined;
    const linked = prepare(compiled, f.target, undefined, [...trail, key], names);
    if (linked === undefined) return undefined;
    const as = `linked${String(names.next++)}`;
    steps.push(...linked.steps, { do: 'create', object: f.target, as, values: linked.values });
    values[f.key] = { $ref: as };
  }
  return { steps, values };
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
  for (const sc of bp.scenarios)
    for (const st of sc.steps) {
      if ('values' in st) for (const v of Object.values(st.values ?? {})) scan(v);
      if (st.do === 'check') scan(st.equals);
    }
  return seen.size === 1 ? ([...seen][0] ?? 'XTS') : 'XTS';
}
