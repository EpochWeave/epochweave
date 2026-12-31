import type { Engine } from '@ew/kernel';
import {
  capacitiesTouching,
  decodeValues,
  encodeValues,
  objectModels,
  shortageAmong,
  shortageError,
  takesMore,
  type ObjectModel,
} from '@ew/platform/data';
import type { ResolvedComponent } from '@ew/platform/layering';
import { startingValues, type Scenario, type ScenarioResult, type ScenarioStep, type ScenarioStepResult } from '@ew/shared/contracts';
import { DomainError, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { RecordRules, sameValue, type LinkedRecords, dayIn } from './record-rules';
import { sequenceFormat } from '../domain/sequence';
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
 * Runs scenarios on metadata in memory: field checks, status flows, validation models, locks, numbers,
 * unique values and what can run out, as saves and transitions apply them, without storing anything or running workflows. Used to
 * test proposed metadata before it is applied. Role limits on transitions are taken as held.
 */
export class ScenarioRunner {
  private readonly rules: RecordRules;
  private readonly models: ReadonlyMap<string, ObjectModel>;
  private readonly setting: (name: string) => string | boolean | null;

  constructor(
    components: ReadonlyMap<string, ResolvedComponent>,
    engine: Engine,
    private readonly clock: Clock = systemClock,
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
          const were = new Map([...records].map(([name, r]) => [name, { ...r }]));
          try {
            await this.act(records, step.step);
          } catch (e) {
            refusal = describe(e);
            records.clear();
            for (const [name, r] of were) records.set(name, r);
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
        out[name] = { amount: added(money.map((v) => v.amount)), currency: [...currencies][0] };
      } else out[name] = added(amounts);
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

  /**
   * Works out again what sums a changed record, the parts that read what changed in it, and then what follows from
   * those (ADR 0048, ADR 0067). Circles are refused before a scenario runs.
   */
  private follow(records: Map<string, Rec>, object: string, versions: readonly Values[], id: string): void {
    const [before = {}, after] = versions;
    for (const { part, via, fields } of after ? this.rules.partsReading(object, this.models) : []) {
      if (!after || fields.every((k) => sameValue(before[k], after[k]))) continue;
      for (const r of [...records.values()].filter((x) => x.object === part && x.values[via] === id)) {
        const was = r.values;
        r.values = this.rules.calculate(part, this.model(part).fields, was, this.linkedFor(records, part, was, r.id));
        if (JSON.stringify(r.values) !== JSON.stringify(was)) this.follow(records, part, [was, r.values], r.id);
      }
    }
    for (const { via, target } of this.rules.summedBy(object, this.model(object).fields)) {
      const ids = new Set(versions.map((v) => v[via]));
      for (const r of [...records.values()].filter((x) => x.object === target && ids.has(x.id))) {
        const before = r.values;
        const m = this.model(target);
        r.values = this.rules.calculate(target, m.fields, before, this.linkedFor(records, target, before, r.id));
        if (this.rules.guardsFigures(target)) {
          const broken = this.rules.brokenByOthers(target, m.fields, before, r.values, this.linkedFor(records, target, r.values, r.id));
          if (broken.length > 0) throw new DomainError('VALIDATION_FAILED', broken.join('; '));
        }
        if (JSON.stringify(r.values) !== JSON.stringify(before)) this.follow(records, target, [before, r.values], r.id);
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
      const linked = this.filledFromLinks(records, m, this.resolveRefs(records, a.values));
      const given = { ...linked, ...startingValues(m.fields, linked, this.today()) };
      const prepared = this.rules.prepareCreate(a.object, m.fields, given, this.linkedFor(records, a.object, given, undefined));
      this.refuseLockedParent(records, m, null, prepared);
      const values = this.normalize(records, m, { ...prepared, ...this.numbers(records, m, prepared, 'create') }, false);
      const id = uuidv7();
      this.refuseTaken(records, m, id, values);
      records.set(a.as, { id, object: a.object, values });
      this.refuseShortage(records, m, id, null, values);
      this.follow(records, a.object, [values], id);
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
      const after = { ...before, ...saved };
      this.refuseLockedParent(records, m, before, after);
      this.refuseTaken(records, m, r.id, after);
      r.values = after;
      this.refuseShortage(records, m, r.id, before, after);
      this.follow(records, r.object, [before, r.values], r.id);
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
    const moved = { ...before, [t.field]: t.to };
    const numbered = { ...moved, ...this.numbers(records, m, moved, { to: t.to }) };
    r.values = this.rules.calculatesWith(r.object, t.field)
      ? this.rules.calculate(r.object, m.fields, numbered, this.linkedFor(records, r.object, numbered, r.id))
      : numbered;
    this.refuseShortage(records, m, r.id, before, r.values);
    this.follow(records, r.object, [before, r.values], r.id);
  }

  private today(): string {
    return dayIn(this.clock.now().toISOString(), this.timeZone) ?? '';
  }

  /** Numbers the platform gives on this save, counted from the scenario's own records. */
  private numbers(records: Map<string, Rec>, m: ObjectModel, values: Values, when: 'create' | { readonly to: string }): Values {
    return Object.fromEntries(
      this.rules.sequencesDue(m.fields, values, when).flatMap((f) => {
        if (!f.sequence) return [];
        const given = [...records.values()].filter((r) => r.object === m.object.key && (r.values[f.key] ?? '') !== '').length;
        return [[f.key, sequenceFormat(f.sequence, values, this.today()).render(given + 1)]];
      }),
    );
  }

  /** A part of a record that is locked stays as it is, but for fields that stay open. */
  private refuseLockedParent(records: Map<string, Rec>, m: ObjectModel, before: Values | null, after: Values): void {
    const changed = before ? Object.keys(after).filter((k) => !sameValue(after[k], before[k])) : [];
    if (changed.length > 0 && changed.every((k) => m.fields.find((f) => f.key === k)?.editableWhenLocked === true)) return;
    for (const lock of this.rules.parentLocks(m.fields)) {
      const ids = new Set([after[lock.relation], before?.[lock.relation]]);
      const locked = [...records.values()].some((r) => ids.has(r.id) && lock.blocked.includes(String(r.values[lock.field])));
      if (locked) throw new DomainError('CONFLICT', `It is part of a record that is ${lock.labels.join(' or ')}, so it cannot be changed`);
    }
  }

  private refuseTaken(records: Map<string, Rec>, m: ObjectModel, id: string, values: Values): void {
    for (const f of m.fields) {
      if (f.unique !== true || (values[f.key] ?? '') === '') continue;
      if ([...records.values()].some((r) => r.object === m.object.key && r.id !== id && sameValue(r.values[f.key], values[f.key])))
        throw new DomainError('CONFLICT', `Another record has the same "${f.label}"`, { field: f.key });
    }
  }

  private refuseShortage(records: Map<string, Rec>, m: ObjectModel, id: string, before: Values | null, after: Values): void {
    for (const { side, capacity } of capacitiesTouching(this.models, m)) {
      if (!takesMore(capacity, side, before, after)) continue;
      const recordsOf = (object: string): Rec[] => [...records.values()].filter((r) => r.object === object);
      const found = shortageAmong(capacity, recordsOf, { side, id }, this.clock.now());
      if (found) throw shortageError(capacity, found.period, found.short, this.timeZone);
    }
  }
}

/** Amounts added up without the dust that binary fractions leave. */
const added = (amounts: readonly unknown[]): string => String(Number(amounts.reduce((t: number, v) => t + Number(v), 0).toFixed(6)));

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
