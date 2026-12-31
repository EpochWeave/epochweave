import type { Engine } from '@ew/kernel';
import { decodeValues, encodeValues, objectModels, type ObjectModel } from '@ew/platform/data';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { Scenario, ScenarioResult, ScenarioStep, ScenarioStepResult } from '@ew/shared/contracts';
import { DomainError, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { RecordRules, type LinkedRecords, dayIn } from './record-rules';
import { settingReader } from '../domain/settings';

type Values = Record<string, unknown>;
type Action = Extract<ScenarioStep, { do: 'create' | 'update' | 'transition' }>;

interface Rec {
  readonly id: string;
  readonly object: string;
  values: Values;
}

const describe = (e: unknown): string => {
  if (e instanceof DomainError) {
    const fields = e.details['fields'] as Record<string, string> | undefined;
    const failures = e.details['failures'] as { message: string }[] | undefined;
    const extra = fields ? Object.entries(fields).map(([k, v]) => `${k} ${v}`) : (failures ?? []).map((f) => f.message);
    return extra.length > 0 ? `${e.message}: ${extra.join('; ')}` : e.message;
  }
  return e instanceof Error ? e.message : String(e);
};

const same = (a: unknown, b: unknown): boolean => {
  const norm = (v: unknown): unknown => {
    if (v === undefined) return null;
    if (v !== null && typeof v === 'object' && !Array.isArray(v) && 'amount' in v) {
      const m = v as { amount: unknown; currency?: unknown };
      return { amount: Number(m.amount), currency: m.currency };
    }
    return typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
  };
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
};

/**
 * Runs scenarios on metadata in memory: field checks, status flows and validation models, exactly
 * as saves and transitions apply them, without storing anything or running workflows. Used to
 * test proposed metadata before it is applied. Role limits on transitions are taken as held.
 */
export class ScenarioRunner {
  private readonly rules: RecordRules;
  private readonly models: ReadonlyMap<string, ObjectModel>;
  private readonly setting: (name: string) => string | boolean | null;

  constructor(
    components: ReadonlyMap<string, ResolvedComponent>,
    engine: Engine,
    clock: Clock = systemClock,
    private readonly timeZone = 'UTC',
    /** Settings and rates as the workspace has them; without them settings take their defaults and rates are empty. */
    private readonly env: {
      readonly setting?: (name: string) => string | boolean | null;
      readonly rate?: (from: string, to: string, day: string) => string | null;
      readonly baseCurrency?: string;
    } = {},
  ) {
    this.rules = new RecordRules(components, engine, clock);
    this.setting = env.setting ?? settingReader(components);
    this.models = objectModels(components);
  }

  async run(scenarios: readonly Scenario[]): Promise<ScenarioResult[]> {
    const out: ScenarioResult[] = [];
    for (const s of scenarios) out.push(await this.one(s));
    return out;
  }

  private async one(s: Scenario): Promise<ScenarioResult> {
    const records = new Map<string, Rec>();
    const steps: ScenarioStepResult[] = [];
    for (const [index, step] of s.steps.entries()) {
      try {
        if (step.do === 'expect') {
          const r = this.record(records, step.record);
          const actual = r.values[step.field];
          // A link is expected as { $ref }: compare with that record's id.
          const e = step.equals;
          const expected =
            e !== null && typeof e === 'object' && !Array.isArray(e) && '$ref' in e ? this.record(records, String(e.$ref)).id : step.equals;
          if (!same(actual, expected))
            throw new Error(`${step.record}.${step.field} is ${JSON.stringify(actual ?? null)}, expected ${JSON.stringify(step.equals)}`);
          steps.push({ index, ok: true, message: `${step.record}.${step.field} is ${JSON.stringify(step.equals)}` });
        } else if (step.do === 'expectRefused') {
          let refusal: string | undefined;
          try {
            await this.act(records, step.step);
          } catch (e) {
            refusal = describe(e);
          }
          if (refusal === undefined) throw new Error(`${this.label(step.step)} was allowed, but should have been refused`);
          if (step.because !== undefined && !refusal.toLowerCase().includes(step.because.toLowerCase()))
            throw new Error(`${this.label(step.step)} was refused, but for another reason: ${refusal}`);
          steps.push({ index, ok: true, message: `${this.label(step.step)} was refused: ${refusal}` });
        } else {
          await this.act(records, step);
          steps.push({ index, ok: true, message: this.label(step) });
        }
      } catch (e) {
        steps.push({ index, ok: false, message: describe(e) });
        // Later steps depend on this one; stop here.
        return { name: s.name, origin: s.origin, ok: false, steps };
      }
    }
    return { name: s.name, origin: s.origin, ok: true, steps };
  }

  private label(a: Action): string {
    return a.do === 'create' ? `Create ${a.as} (${a.object})` : a.do === 'update' ? `Update ${a.record}` : `${a.event} on ${a.record}`;
  }

  private record(records: Map<string, Rec>, ref: string): Rec {
    const r = records.get(ref);
    if (!r) throw new Error(`No record named ${ref} was created earlier in this scenario`);
    return r;
  }

  private model(object: string): ObjectModel {
    const m = this.models.get(object);
    if (!m) throw new DomainError('NOT_FOUND', `There is no object "${object}"`);
    return m;
  }

  /**
   * What the object's rules read beyond the record: linked records, and aggregates over the
   * scenario's other records (filtered as the database would: an empty value never matches, but
   * for "not equal"; the record itself is left out).
   */
  private linkedFor(records: Map<string, Rec>, object: string, values: Values, id: string | undefined): LinkedRecords {
    const out: Record<string, unknown> = {};
    for (const d of this.rules.daysFor(object)) out[d.name] = dayIn(values[d.field], this.timeZone);
    for (const st of this.rules.settingsFor(object)) out[st.name] = this.setting(st.setting);
    for (const r of this.rules.ratesFor(object)) {
      const money = r.amount.map((k) => values[k]).find((v) => typeof v === 'object' && v !== null && 'currency' in v) as
        { currency: string } | undefined;
      const base = this.env.baseCurrency ?? (this.setting('workspace.baseCurrency') as string | null) ?? undefined;
      const dated = r.date !== undefined && !r.date.includes('.') ? values[r.date] : undefined;
      const day = typeof dated === 'string' ? dated.slice(0, 10) : new Date().toISOString().slice(0, 10);
      out[r.name] = !money || !base ? null : money.currency === base ? '1' : (this.env.rate?.(money.currency, base, day) ?? null);
    }
    for (const k of this.rules.linkedFields(object)) {
      const target = values[k];
      const hit = typeof target === 'string' ? [...records.values()].find((x) => x.id === target) : undefined;
      out[k] = hit ? { ...hit.values, id: hit.id } : null;
    }
    for (const { link, sub } of this.rules.deepLinks(object)) {
      const first = out[link] as Record<string, unknown> | null | undefined;
      if (!first) continue;
      const target = first[sub];
      const hit = typeof target === 'string' ? [...records.values()].find((x) => x.id === target) : undefined;
      out[link] = { ...first, [sub]: hit ? { ...hit.values, id: hit.id } : null };
    }
    for (const { name, spec } of this.rules.aggregatesFor(object)) {
      const matching = [...records.values()].filter(
        (r) =>
          r.object === spec.object &&
          r.id !== id &&
          spec.where.every((w) => {
            const right = w.value !== undefined ? w.value : w.this === 'id' ? id : values[w.this ?? ''];
            return matches(w.op, r.values[w.field], right);
          }),
      );
      if (spec.measure === 'count') {
        out[name] = matching.length;
        continue;
      }
      const amounts = matching.map((r) => r.values[spec.field ?? '']).filter((v) => v !== undefined && v !== null);
      if (amounts.length === 0) {
        out[name] = null;
        continue;
      }
      const money = amounts.filter((v): v is { amount: string; currency: string } => typeof v === 'object');
      if (money.length > 0) {
        const currencies = new Set(money.map((v) => v.currency));
        if (currencies.size > 1)
          throw new DomainError('VALIDATION_FAILED', `${spec.field ?? ''} is in several currencies, so it cannot be added up`);
        out[name] = { amount: String(money.reduce((t, v) => t + Number(v.amount), 0)), currency: [...currencies][0] };
      } else out[name] = String(amounts.reduce((t: number, v) => t + Number(v), 0));
    }
    return out;
  }

  /** What a save leaves empty and takes from a linked record (ADR 0050). */
  private filledFromLinks(records: Map<string, Rec>, m: ObjectModel, values: Values): Values {
    const out = { ...values };
    for (const f of m.fields) {
      const [link, source] = f.fillFrom?.split('.') ?? [];
      if (link === undefined || source === undefined || (out[f.key] ?? '') !== '') continue;
      const from = [...records.values()].find((r) => r.id === out[link])?.values[source];
      if (from !== undefined && from !== null) out[f.key] = from;
    }
    return out;
  }

  /** Works out again what sums a changed record, and then what sums those (ADR 0048). Circles are refused before a scenario runs. */
  private follow(records: Map<string, Rec>, object: string, versions: readonly Values[]): void {
    for (const { via, target } of this.rules.summedBy(object, this.model(object).fields)) {
      const ids = new Set(versions.map((v) => v[via]));
      for (const r of [...records.values()].filter((x) => x.object === target && ids.has(x.id))) {
        const before = r.values;
        const m = this.model(target);
        r.values = this.rules.calculate(target, m.fields, before, this.linkedFor(records, target, before, r.id));
        if (JSON.stringify(r.values) !== JSON.stringify(before)) this.follow(records, target, [before, r.values]);
      }
    }
  }

  /** Values with { $ref } replaced by the ids of the scenario's records. */
  private resolveRefs(records: Map<string, Rec>, values: Values): Values {
    const resolved: Values = {};
    for (const [k, v] of Object.entries(values)) {
      if (v !== null && typeof v === 'object' && !Array.isArray(v) && '$ref' in v) resolved[k] = this.record(records, String(v.$ref)).id;
      else resolved[k] = v;
    }
    return resolved;
  }

  /** Resolve { $ref } values to the ids of the scenario's records, then check them like a save. */
  private normalize(records: Map<string, Rec>, m: ObjectModel, values: Values, partial: boolean): Values {
    const resolved = this.resolveRefs(records, values);
    const encoded = encodeValues(m.fields, m.table.columns, resolved, partial);
    const decoded = decodeValues(m.fields, m.table.columns, encoded);
    return partial ? Object.fromEntries(Object.keys(resolved).map((k) => [k, decoded[k] ?? null])) : decoded;
  }

  private async act(records: Map<string, Rec>, a: Action): Promise<void> {
    if (a.do === 'create') {
      const m = this.model(a.object);
      // Links name records of the scenario; rules see their ids, as they do on a real save.
      const given = this.filledFromLinks(records, m, this.resolveRefs(records, a.values));
      const prepared = this.rules.prepareCreate(a.object, m.fields, given, this.linkedFor(records, a.object, given, undefined));
      const values = this.normalize(records, m, prepared, false);
      records.set(a.as, { id: uuidv7(), object: a.object, values });
      this.follow(records, a.object, [values]);
      return;
    }
    const r = this.record(records, a.record);
    const m = this.model(r.object);
    if (a.do === 'update') {
      const changes = this.normalize(records, m, a.values, true);
      const saved = this.rules.checkUpdate(
        r.object,
        m.fields,
        r.values,
        changes,
        this.linkedFor(records, r.object, { ...r.values, ...changes }, r.id),
      );
      const before = r.values;
      r.values = { ...before, ...saved };
      this.follow(records, r.object, [before, r.values]);
      return;
    }
    const t = await this.rules.transition(
      r.object,
      m.fields,
      r.values,
      a.event,
      () => Promise.resolve(true),
      a.field,
      this.linkedFor(records, r.object, r.values, r.id),
    );
    const before = r.values;
    r.values = { ...before, [t.field]: t.to };
    this.follow(records, r.object, [before, r.values]);
  }
}

/** One filter of an aggregate on one value, as SQL would decide it. */
function matches(op: string, left: unknown, right: unknown): boolean {
  if (op === 'in') return Array.isArray(right) && right.some((r) => matches('eq', left, r));
  if (left === undefined || left === null || right === undefined || right === null)
    return op === 'neq' && (left === undefined || left === null);
  const n = (v: unknown): unknown => (typeof v === 'object' && v !== null && 'amount' in v ? Number(v.amount) : v);
  const a = n(left);
  const b = n(right);
  const num = typeof a === 'number' || typeof b === 'number';
  const x = num ? Number(a) : String(a);
  const y = num ? Number(b) : String(b);
  switch (op) {
    case 'eq':
      return x === y;
    case 'neq':
      return x !== y;
    case 'gt':
      return x > y;
    case 'gte':
      return x >= y;
    case 'lt':
      return x < y;
    default:
      return x <= y;
  }
}
