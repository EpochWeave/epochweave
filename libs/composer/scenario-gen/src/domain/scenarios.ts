import { sameName, type Blueprint, type BlueprintStep, type Compiled, type CompiledObject } from '@ew/composer/blueprint';
import type { ScenarioInput, ScenarioStep } from '@ew/shared/contracts';

type Field = CompiledObject['fields'][number];
type Value = string | number | boolean | readonly string[];

/** A field value written the way people write it, as the API takes it. */
function toValue(f: Field, v: Value, problems: string[], where: string): unknown {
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
      if (typeof v === 'number') {
        if (!f.currency) problems.push(`${where}: give ${f.name} with a currency, such as "100 KES"`);
        return { amount: String(v), currency: f.currency ?? 'XTS' };
      }
      const m = /^\s*(-?[\d,]+(?:\.\d+)?)\s*([A-Za-z]{3})?\s*$/.exec(String(v));
      if (!m) {
        problems.push(`${where}: "${String(v)}" is not an amount of money`);
        return v;
      }
      return { amount: (m[1] ?? '').replace(/,/g, ''), currency: (m[2] ?? f.currency ?? 'XTS').toUpperCase() };
    }
    case 'decimal':
      return String(v);
    case 'integer':
      return typeof v === 'number' ? v : Number(v);
    default:
      return v;
  }
}

/**
 * Translate the blueprint's scenarios, written with names, into scenario tests with keys. Anything
 * that does not match the compiled metadata is reported, not guessed.
 */
export function compileScenarios(bp: Blueprint, compiled: Compiled): { scenarios: ScenarioInput[]; problems: string[] } {
  const problems: string[] = [];
  const scenarios: ScenarioInput[] = [];
  for (const s of bp.scenarios) {
    const kinds = new Map<string, CompiledObject>();
    const steps: ScenarioStep[] = [];
    const objectOf = (name: string): CompiledObject | undefined => compiled.objects.find((o) => sameName(o.name, name) || o.key === name);
    const values = (o: CompiledObject, vs: Readonly<Record<string, Value>> | undefined, where: string): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(vs ?? {})) {
        const f = o.fields.find((x) => sameName(x.name, k) || x.key === k);
        if (!f) problems.push(`${where}: ${o.name} has no field "${k}"`);
        else out[f.key] = toValue(f, v, problems, where);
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
      if (o.statusField !== undefined && (sameName(b.field, 'status') || sameName(b.field, 'stage') || b.field === o.statusField)) {
        const st = o.states.find((x) => sameName(x.name, String(b.equals)) || x.key === b.equals);
        if (!st) problems.push(`${where}: "${String(b.equals)}" is not a state of ${o.name}`);
        return { do: 'expect', record: b.record, field: o.statusField, equals: st?.key ?? b.equals };
      }
      const f = o.fields.find((x) => sameName(x.name, b.field) || x.key === b.field);
      if (!f) {
        problems.push(`${where}: ${o.name} has no field "${b.field}"`);
        return undefined;
      }
      return { do: 'expect', record: b.record, field: f.key, equals: toValue(f, b.equals, problems, where) };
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
    // Related records a new record needs first (required relations), created with their own required values.
    const setup: ScenarioStep[] = [];
    const values = (skip?: string): Record<string, unknown> => {
      const v: Record<string, unknown> = {};
      for (const f of o.fields) {
        if (!f.required || f.key === skip || f.type === 'status') continue;
        if (f.type === 'relation') v[f.key] = { $ref: `rel${f.key.charAt(0).toUpperCase()}${f.key.slice(1)}`.slice(0, 40) };
        else v[f.key] = sample(f);
      }
      return v;
    };
    for (const f of o.fields.filter((x) => x.required && x.type === 'relation')) {
      const target = compiled.objects.find((x) => x.key === f.target);
      if (!target) continue;
      const tv: Record<string, unknown> = {};
      for (const tf of target.fields) if (tf.required && tf.type !== 'relation' && tf.type !== 'status') tv[tf.key] = sample(tf);
      setup.push({ do: 'create', object: target.key, as: `rel${f.key.charAt(0).toUpperCase()}${f.key.slice(1)}`.slice(0, 40), values: tv });
    }
    const unresolved = o.fields.some((f) => f.required && f.type === 'relation' && !compiled.objects.some((x) => x.key === f.target));
    if (unresolved) continue;
    out.push({
      name: `A ${o.name.toLowerCase()} can be created with its required fields`,
      origin: 'generated',
      steps: [...setup, { do: 'create', object: o.key, as: 'record', values: values() }],
    });
    for (const f of o.fields.filter((x) => x.required && x.type !== 'status')) {
      out.push({
        name: `A ${o.name.toLowerCase()} needs ${f.name.toLowerCase()}`,
        origin: 'generated',
        steps: [
          ...setup,
          { do: 'expectRefused', step: { do: 'create', object: o.key, as: 'record', values: values(f.key) }, because: 'required' },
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
          ...setup,
          { do: 'create', object: o.key, as: 'record', values: values() },
          ...path.map((event): ScenarioStep => ({ do: 'transition', record: 'record', event, field })),
          { do: 'expect', record: 'record', field, equals: st.key },
        ],
      });
    }
  }
  return out;
}
