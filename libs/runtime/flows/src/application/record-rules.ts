import type { Engine, ModelDefinition, ModelElement, ValueJson } from '@ew/kernel';
import { EngineError } from '@ew/kernel';
import type { ResolvedComponent } from '@ew/platform/layering';
import {
  flowPropsSchema,
  furtherOff,
  modelPropsSchema,
  readChecks,
  type FieldProps,
  type ModelAggregate,
  type ModelProps,
} from '@ew/shared/contracts';
import { DomainError, stableStringify, systemClock, type Clock } from '@ew/shared/utils';
import { compileFlow, transitionsFrom, type Flow, type Transition } from '../domain/flow';

/** Why a rule said no: one failed check of one model. */
export interface RuleFailure {
  readonly model: string;
  readonly check?: string;
  readonly message: string;
  readonly item?: number;
}

/** A transition someone could make now, and whether they may. */
export interface TransitionOption {
  readonly field: string;
  readonly event: string;
  readonly label?: string;
  readonly from: string;
  readonly to: string;
  readonly allowed: boolean;
  /** Why not, when not allowed. */
  readonly reasons: readonly string[];
}

export interface TransitionResult {
  readonly field: string;
  readonly event: string;
  readonly from: string;
  readonly to: string;
}

/** Does the caller hold one of these workspace roles? (Answered by access control.) */
/** Whether the caller holds one of these roles; when not, their names may be given instead of false. */
export type RoleCheck = (roles: readonly string[]) => Promise<boolean | readonly string[]>;

type Values = Readonly<Record<string, unknown>>;

/**
 * What the caller loaded for rules that read beyond the record: linked records by link field (the
 * record's id and values, or null when the link is empty or not readable), and what the rules ask for
 * (a count, a sum, or null for a sum over nothing) by the name each was asked under.
 */
export type LinkedRecords = Readonly<Record<string, unknown>>;

/** An aggregate a rule of an object needs, with the name its value goes under. */
export interface RuleAggregate {
  readonly name: string;
  readonly spec: ModelAggregate;
}

interface RecordModel {
  readonly id: string;
  readonly props: ModelProps;
  readonly definition: ModelDefinition;
  readonly inputs: readonly string[];
  /** Inputs that are a linked record (a link field read as { record: {...} }), with the types of its fields. */
  readonly linked: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
  /** Inputs computed from other records, with their types. */
  readonly aggregates: ReadonlyMap<string, { readonly spec: ModelAggregate; readonly type: unknown }>;
}

/**
 * What a model asks of its caller, by what it is. Two models may call different things by one name, and each
 * must get its own.
 */
const asked = (kind: 'aggregate' | 'day' | 'setting' | 'rate', what: unknown): string => `${kind} ${stableStringify(what)}`;

/** Records of `part` read these fields of the record that `via` links them to. */
interface PartReading {
  readonly part: string;
  readonly via: string;
  readonly fields: readonly string[];
}

/** Who may make a move, by name ("Owner or Front desk"), when the caller may not. */
async function othersWho(t: Transition, holds: RoleCheck): Promise<string | undefined> {
  if (!t.roles) return undefined;
  const answer = await holds(t.roles);
  if (answer === true) return undefined;
  const names = answer === false ? t.roles : answer;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1) ?? ''}` : (names[0] ?? 'another role');
}

/**
 * The record rules of one workspace version: status flows and the validation models that run on
 * save and on transitions. Built from resolved metadata; holds no business logic of its own.
 */
export class RecordRules {
  private readonly flows = new Map<string, Flow[]>();
  private readonly models = new Map<string, RecordModel>();
  private readonly parts = new Map<string, readonly PartReading[]>();

  constructor(
    components: ReadonlyMap<string, ResolvedComponent>,
    private readonly engine: Engine,
    private readonly clock: Clock = systemClock,
  ) {
    for (const c of components.values()) {
      if (c.type === 'flow') {
        const p = flowPropsSchema.safeParse(c.props);
        if (!p.success) continue;
        const f = compileFlow(c.id, p.data);
        this.flows.set(f.object, [...(this.flows.get(f.object) ?? []), f]);
      } else if (c.type === 'model') {
        const p = modelPropsSchema.safeParse(c.props);
        if (!p.success || p.data.object === undefined) continue;
        const elements = p.data.elements as unknown as ModelElement[];
        this.models.set(c.id, {
          id: c.id,
          props: p.data,
          definition: { ...(p.data.outputs ? { outputs: p.data.outputs } : {}), elements },
          inputs: elements.filter((e) => e.kind === 'input').map((e) => e.name),
          aggregates: new Map(
            Object.entries(p.data.aggregates ?? {}).map(([name, spec]) => [
              name,
              { spec, type: (elements.find((e) => e.kind === 'input' && e.name === name) as { type?: unknown } | undefined)?.type },
            ]),
          ),
          linked: new Map(
            elements
              .filter((e) => e.kind === 'input')
              .flatMap((e) => {
                const t = (e as { type?: unknown }).type;
                return t !== null && typeof t === 'object' && 'record' in t
                  ? [[e.name, (t as { record: Record<string, unknown> }).record] as const]
                  : [];
              }),
          ),
        });
      }
    }
  }

  flowsOf(object: string): readonly Flow[] {
    return this.flows.get(object) ?? [];
  }

  /** The aggregates the rules of an object need; callers compute them (LinkedRecords). */
  aggregatesFor(object: string): RuleAggregate[] {
    const guards = this.guardsOf(object);
    const out = new Map<string, RuleAggregate>();
    for (const m of this.models.values())
      if (m.props.object === object || guards.has(m.id))
        for (const { spec } of m.aggregates.values()) out.set(asked('aggregate', spec), { name: asked('aggregate', spec), spec });
    return [...out.values()];
  }

  /** Inputs holding the calendar day of a date-time field; callers fill them in the workspace's time zone. */
  daysFor(object: string): { name: string; field: string }[] {
    const fields = new Set(this.modelsFor(object).flatMap((m) => Object.values(m.props.days ?? {})));
    return [...fields].map((field) => ({ name: asked('day', field), field }));
  }

  /** The models that are a condition of one move of the object's records. */
  private guardsOf(object: string): Set<string> {
    return new Set(this.flowsOf(object).flatMap((f) => [...f.states.values()].flatMap((s) => s.transitions.flatMap((t) => t.guard ?? []))));
  }

  private modelsFor(object: string): RecordModel[] {
    const guards = this.guardsOf(object);
    return [...this.models.values()].filter((m) => m.props.object === object || guards.has(m.id));
  }

  /** Inputs holding a setting (ADR 0025); callers fill them by name ("workspace.baseCurrency"). */
  settingsFor(object: string): { name: string; setting: string }[] {
    const settings = new Set(this.modelsFor(object).flatMap((m) => Object.values(m.props.settings ?? {})));
    return [...settings].map((setting) => ({ name: asked('setting', setting), setting }));
  }

  /** Inputs holding an exchange rate to the base currency (ADR 0026); callers fill them. */
  ratesFor(object: string): { name: string; amount: readonly string[]; date?: string }[] {
    const out = new Map<string, { amount: readonly string[]; date?: string }>();
    for (const m of this.modelsFor(object)) for (const spec of Object.values(m.props.rates ?? {})) out.set(asked('rate', spec), spec);
    return [...out].map(([name, spec]) => ({ name, ...spec }));
  }

  /** The link fields whose records the rules of an object read; callers load them (LinkedRecords). */
  linkedFields(object: string): string[] {
    const guards = this.guardsOf(object);
    const names = new Set<string>();
    for (const m of this.models.values()) if (m.props.object === object || guards.has(m.id)) for (const k of m.linked.keys()) names.add(k);
    return [...names];
  }

  /** Links of linked records that the rules read as records too ("Loan.Member.Name"); callers load them. */
  deepLinks(object: string): { link: string; sub: string }[] {
    const guards = this.guardsOf(object);
    const out = new Map<string, { link: string; sub: string }>();
    for (const m of this.models.values()) {
      if (m.props.object !== object && !guards.has(m.id)) continue;
      for (const [link, rec] of m.linked)
        for (const [sub, t] of Object.entries(rec))
          if (t !== null && typeof t === 'object' && 'record' in t) out.set(`${link}.${sub}`, { link, sub });
    }
    return [...out.values()];
  }

  /** New records start in each flow's initial state; nobody picks another one. Then save rules run. */
  prepareCreate(object: string, fields: readonly FieldProps[], values: Values, linked?: LinkedRecords): Record<string, unknown> {
    // Numbers are given by the platform, never typed (ADR 0021).
    const numbered = new Set(fields.filter((f) => f.sequence !== undefined).map((f) => f.key));
    const out: Record<string, unknown> = Object.fromEntries(Object.entries(values).filter(([k]) => !numbered.has(k)));
    for (const f of this.flowsOf(object)) {
      const given = values[f.field];
      if (given !== undefined && given !== null && given !== f.initial)
        throw new DomainError('VALIDATION_FAILED', `New records start as "${f.initial}" in ${f.name}; move them on with a transition`, {
          field: f.field,
        });
      out[f.field] = f.initial;
    }
    const calculated = this.calculate(object, fields, out, linked);
    this.assertValid(object, fields, calculated, 'save', linked);
    return calculated;
  }

  /**
   * Status fields change only through transitions. Calculated fields are recalculated; save rules
   * run on the record as it would be. Returns the changes to save, calculated values included.
   */
  checkUpdate(
    object: string,
    fields: readonly FieldProps[],
    current: Values,
    changes: Values,
    linked?: LinkedRecords,
  ): Record<string, unknown> {
    for (const f of this.flowsOf(object)) {
      if (f.field in changes && changes[f.field] !== current[f.field])
        throw new DomainError('VALIDATION_FAILED', `Change "${f.field}" with a transition of ${f.name}, not by editing it`, {
          field: f.field,
        });
    }
    const numbered = new Set(fields.filter((f) => f.sequence !== undefined).map((f) => f.key));
    for (const k of Object.keys(changes))
      if (numbered.has(k) && !sameValue(changes[k], current[k]))
        throw new DomainError('VALIDATION_FAILED', `"${k}" is numbered by the platform and cannot be changed`, { field: k });
    const locked = this.lockedState(object, current);
    if (locked) {
      const free = new Set(fields.filter((f) => f.editableWhenLocked === true).map((f) => f.key));
      const blocked = Object.keys(changes).filter((k) => !free.has(k) && !sameValue(changes[k], current[k]));
      if (blocked.length > 0)
        throw new DomainError('CONFLICT', `This record is ${locked.label}, so it cannot be changed`, {
          state: locked.state,
          fields: blocked,
        });
    }
    const next = this.calculate(object, fields, { ...current, ...changes }, linked);
    this.assertValid(object, fields, next, 'save', linked, current);
    const calculated = new Set(this.calculatedFields(object, fields));
    const out: Record<string, unknown> = Object.fromEntries(Object.entries(changes).filter(([k]) => !calculated.has(k)));
    for (const k of calculated) if (!sameValue(next[k], current[k])) out[k] = next[k];
    return out;
  }

  /** The locked state the record is in, if any (ADR 0021). */
  lockedState(object: string, values: Values): { field: string; state: string; label: string } | undefined {
    for (const f of this.flowsOf(object)) {
      const state = values[f.field];
      if (typeof state !== 'string') continue;
      const st = f.states.get(state);
      if (st?.lock) return { field: f.field, state, label: (st.label ?? state).toLowerCase() };
    }
    return undefined;
  }

  /**
   * The records this one is part of that can lock it: each parent relation whose target has locked
   * states, with the status field and the states that refuse changes to its lines.
   */
  parentLocks(fields: readonly FieldProps[]): { relation: string; target: string; field: string; blocked: string[]; labels: string[] }[] {
    const out: { relation: string; target: string; field: string; blocked: string[]; labels: string[] }[] = [];
    for (const f of fields) {
      // A part that stays open when its parent locks (an allocation of a payment to an issued invoice).
      if (f.type !== 'relation' || f.parent !== true || f.target === undefined || f.lockWithParent === false) continue;
      for (const flow of this.flowsOf(f.target)) {
        const locked = [...flow.states.entries()].filter(([, st]) => st.lock);
        if (locked.length > 0)
          out.push({
            relation: f.key,
            target: f.target,
            field: flow.field,
            blocked: locked.map(([k]) => k),
            labels: locked.map(([k, st]) => (st.label ?? k).toLowerCase()),
          });
      }
    }
    return out;
  }

  /**
   * Sequence fields due a number: on create, or when a transition enters a state for the first time
   * (the field is still empty).
   */
  sequencesDue(fields: readonly FieldProps[], values: Values, when: 'create' | { readonly to: string }): FieldProps[] {
    return fields.filter((f) => {
      if (f.sequence === undefined) return false;
      if (when === 'create') return f.sequence.on === 'create';
      const v = values[f.key];
      return f.sequence.on === when.to && (v === undefined || v === null || v === '');
    });
  }

  /** Fields of an object that its calculation models fill on save; people cannot type into them. */
  calculatedFields(object: string, fields: readonly FieldProps[]): string[] {
    const keys = new Set(fields.map((f) => f.key));
    return [...new Set(this.calculationsFor(object).flatMap((m) => this.outputsOf(m).filter((o) => keys.has(o))))];
  }

  /**
   * Run the object's calculation models that run on save and put each output that names a field
   * into that field (ADR 0019). A typed value of a calculated field is replaced.
   */
  calculate(object: string, fields: readonly FieldProps[], values: Values, linked?: LinkedRecords): Record<string, unknown> {
    const out: Record<string, unknown> = { ...values };
    const byKey = new Map(fields.map((f) => [f.key, f]));
    for (const m of this.calculationsFor(object)) {
      const input = this.inputOf(m, fields, out, linked);
      let outputs: Record<string, ValueJson>;
      try {
        outputs = this.engine.evaluate(m.definition, input, { asOf: this.clock.now().toISOString().slice(0, 10) }).outputs;
      } catch (e) {
        if (e instanceof EngineError)
          throw new DomainError('VALIDATION_FAILED', `${m.props.name} could not run: ${e.message}`, {
            failures: [{ model: m.id, message: e.message }],
          });
        throw e;
      }
      for (const [name, v] of Object.entries(outputs)) {
        const f = byKey.get(name);
        if (f !== undefined) out[name] = fromEngine(f, v);
      }
    }
    return out;
  }

  /**
   * The records to work out again when a record of `object` changes: those it is part of, and those
   * whose calculations sum it, each by the field that links to them.
   */
  summedBy(object: string, fields: readonly FieldProps[]): { readonly via: string; readonly target: string }[] {
    const links = fields.filter((f) => f.type === 'relation' && f.target !== undefined);
    return links.flatMap((f) => {
      const target = f.target ?? '';
      const summed = this.calculationsFor(target).some((m) =>
        [...m.aggregates.values()].some(
          ({ spec }) => spec.object === object && spec.where.some((w) => w.field === f.key && w.op === 'eq' && w.this === 'id'),
        ),
      );
      return f.parent === true || summed ? [{ via: f.key, target }] : [];
    });
  }

  /** The objects whose records are worked out from fields of the `object` they are part of (ADR 0067). */
  partsReading(object: string, all: ReadonlyMap<string, { readonly fields: readonly FieldProps[] }>): readonly PartReading[] {
    const known = this.parts.get(object);
    if (known) return known;
    const found = [...all].flatMap(([part, { fields }]) =>
      this.wholesRead(part)
        .filter(({ via }) => fields.some((f) => f.key === via && f.type === 'relation' && f.target === object))
        .map((x) => ({ part, ...x })),
    );
    this.parts.set(object, found);
    return found;
  }

  /** The links by which an object's calculations follow the records it is part of, with the fields they read there. */
  wholesRead(object: string): { readonly via: string; readonly fields: readonly string[] }[] {
    const out = new Map<string, Set<string>>();
    for (const m of this.calculationsFor(object))
      for (const via of m.props.follows ?? []) out.set(via, new Set([...(out.get(via) ?? []), ...Object.keys(m.linked.get(via) ?? {})]));
    return [...out].map(([via, fields]) => ({ via, fields: [...fields] }));
  }

  /** Calculation models of an object that run on save, in force today: each after those it uses, else by name. */
  private calculationsFor(object: string): RecordModel[] {
    const today = this.clock.now().toISOString().slice(0, 10);
    const models = [...this.models.values()]
      .filter(
        (m) =>
          m.props.object === object &&
          m.props.purpose === 'calculation' &&
          m.props.on === 'save' &&
          m.props.enabled !== false &&
          (m.props.effectiveFrom === undefined || m.props.effectiveFrom <= today) &&
          (m.props.effectiveTo === undefined || today <= m.props.effectiveTo),
      )
      .sort((a, b) => a.id.localeCompare(b.id));
    return inOrderOfNeed(
      models,
      (m) => m.inputs,
      (m) => this.outputsOf(m),
    );
  }

  /** One model's result for a record, with the values it was given. Throws an EngineError when there is none. */
  tryOut(
    id: string,
    fields: readonly FieldProps[],
    values: Values,
    linked: LinkedRecords,
  ): { result: unknown; used: Record<string, unknown> } {
    const m = this.models.get(id);
    const [output = ''] = m ? this.outputsOf(m) : [];
    const field = fields.find((f) => f.key === output);
    if (!m || !field) throw new DomainError('NOT_FOUND', `No calculation ${id}`);
    const used = this.inputOf(m, fields, values, linked);
    const { outputs } = this.engine.evaluate(m.definition, used, { asOf: this.clock.now().toISOString().slice(0, 10) });
    const seen = Object.entries(used).flatMap(([name, v]): [string, unknown][] =>
      m.linked.has(name) ? Object.entries((v ?? {}) as Values).map(([k, x]) => [`${name}.${k}`, x]) : [[name, v]],
    );
    return { result: fromEngine(field, outputs[output] ?? null), used: Object.fromEntries(seen) };
  }

  calculatesWith(object: string, field: string): boolean {
    return this.calculationsFor(object).some((m) => m.inputs.includes(field));
  }

  private outputsOf(m: RecordModel): string[] {
    return m.props.outputs ?? m.definition.elements.filter((e) => e.kind === 'value').map((e) => e.name);
  }

  /** The transitions out of the record's current states, each with whether the caller may make it. */
  async options(
    object: string,
    fields: readonly FieldProps[],
    values: Values,
    holds: RoleCheck,
    linked?: LinkedRecords,
  ): Promise<TransitionOption[]> {
    const out: TransitionOption[] = [];
    for (const f of this.flowsOf(object)) {
      for (const t of transitionsFrom(f, values[f.field] as string | null | undefined)) {
        const reasons = await this.reasonsAgainst(object, fields, values, f, t, holds, linked);
        out.push({
          field: f.field,
          event: t.event,
          ...(t.label !== undefined ? { label: t.label } : {}),
          from: t.from,
          to: t.target,
          allowed: reasons.length === 0,
          reasons,
        });
      }
    }
    return out;
  }

  /** Decide a transition: which field moves from where to where. Throws when it is not allowed. */
  async transition(
    object: string,
    fields: readonly FieldProps[],
    values: Values,
    event: string,
    holds: RoleCheck,
    field?: string,
    linked?: LinkedRecords,
  ): Promise<TransitionResult> {
    const candidates = this.flowsOf(object).filter((f) => field === undefined || f.field === field);
    if (candidates.length === 0)
      throw new DomainError(
        'NOT_FOUND',
        field === undefined ? `${object} has no status flow` : `${object} has no status flow on "${field}"`,
      );
    const matches = candidates.flatMap((f) =>
      transitionsFrom(f, values[f.field] as string | null | undefined)
        .filter((t) => t.event === event)
        .map((t) => ({ f, t })),
    );
    const [hit, ...more] = matches;
    if (!hit) {
      // In the names people know from the buttons and the status, not the keys.
      const label = candidates.flatMap((f) => [...f.states.values()].flatMap((s) => s.transitions)).find((t) => t.event === event)?.label;
      const where = candidates
        .map((f) => {
          const state = values[f.field];
          const named = typeof state === 'string' ? (f.states.get(state)?.label ?? state) : 'empty';
          return `the ${fields.find((x) => x.key === f.field)?.label.toLowerCase() ?? f.field} is ${named}`;
        })
        .join(' and ');
      throw new DomainError('CONFLICT', `"${label ?? event}" is not possible while ${where}`, { event });
    }
    if (more.length > 0)
      throw new DomainError('VALIDATION_FAILED', `"${event}" exists in several flows of ${object}; say which field`, { event });
    const others = await othersWho(hit.t, holds);
    if (hit.t.roles && others !== undefined)
      throw new DomainError('FORBIDDEN', `Only ${others} can use "${hit.t.label ?? event}"`, { roles: [...hit.t.roles] });
    const failures = this.transitionFailures(object, fields, values, hit.f, hit.t, linked);
    if (failures.length > 0) throw rulesFailed(failures);
    return { field: hit.f.field, event, from: hit.t.from, to: hit.t.target };
  }

  /**
   * The guard of a transition checked again on fresh data (ADR 0021): run inside the transaction
   * that holds the record's row lock, with aggregates loaded on that connection. Roles were checked
   * when the move was decided.
   */
  recheck(object: string, fields: readonly FieldProps[], values: Values, move: TransitionResult, linked?: LinkedRecords): void {
    const f = this.flowsOf(object).find((x) => x.field === move.field);
    const t = f ? transitionsFrom(f, move.from).find((x) => x.event === move.event) : undefined;
    if (!f || !t) throw new DomainError('CONFLICT', `"${move.event}" is not possible now`, { event: move.event });
    const failures = this.transitionFailures(object, fields, values, f, t, linked);
    if (failures.length > 0) throw rulesFailed(failures);
  }

  private async reasonsAgainst(
    object: string,
    fields: readonly FieldProps[],
    values: Values,
    f: Flow,
    t: Transition,
    holds: RoleCheck,
    linked?: LinkedRecords,
  ): Promise<string[]> {
    const others = await othersWho(t, holds);
    if (others !== undefined) return [`Only ${others} can do this`];
    return this.transitionFailures(object, fields, values, f, t, linked).map((x) => x.message);
  }

  /** The guard and the object's transition rules, run on the record as it will be after the move. */
  private transitionFailures(
    object: string,
    fields: readonly FieldProps[],
    values: Values,
    f: Flow,
    t: Transition,
    linked?: LinkedRecords,
  ): RuleFailure[] {
    const after = { ...values, [f.field]: t.target };
    // A condition of one move says nothing about the others.
    const guards = this.guardsOf(object);
    const ids = new Set(this.rulesFor(object, 'transition').flatMap((m) => (guards.has(m.id) ? [] : [m.id])));
    if (t.guard !== undefined) ids.add(t.guard);
    return [...ids].flatMap((id) => {
      const m = this.models.get(id);
      return m ? this.run(m, fields, after, linked) : [{ model: id, message: `The rule ${id} is missing` }];
    });
  }

  private rulesFor(object: string, on: 'save' | 'transition'): RecordModel[] {
    const today = this.clock.now().toISOString().slice(0, 10);
    return [...this.models.values()].filter(
      (m) =>
        m.props.object === object &&
        m.props.purpose === 'validation' &&
        m.props.on === on &&
        m.props.enabled !== false &&
        (m.props.effectiveFrom === undefined || m.props.effectiveFrom <= today) &&
        (m.props.effectiveTo === undefined || today <= m.props.effectiveTo),
    );
  }

  private assertValid(
    object: string,
    fields: readonly FieldProps[],
    values: Values,
    on: 'save',
    linked?: LinkedRecords,
    before?: Values,
  ): void {
    const failures = this.rulesFor(object, on).flatMap((m) => {
      const found = this.run(m, fields, values, linked);
      return before === undefined || m.props.alwaysHold === undefined ? found : this.newlyBroken(m, fields, before, values, found, linked);
    });
    if (failures.length > 0) throw rulesFailed(failures);
  }

  /** Whether an object has checks that other records may not break. */
  guardsFigures(object: string): boolean {
    return this.rulesFor(object, 'save').some((m) => (m.props.alwaysHold ?? []).length > 0);
  }

  /**
   * What other records just broke in this one, of the checks that they may not break. One that was broken before
   * lets a change through that does not take it further off, so that a shortage can be made good bit by bit.
   */
  brokenByOthers(object: string, fields: readonly FieldProps[], before: Values, after: Values, linked?: LinkedRecords): string[] {
    return this.rulesFor(object, 'save').flatMap((m) => {
      const always = m.props.alwaysHold ?? [];
      if (always.length === 0) return [];
      const found = this.run(m, fields, after, linked).filter((x) => x.check !== undefined && always.includes(x.check));
      return this.newlyBroken(m, fields, before, after, found, linked).map((x) => x.message);
    });
  }

  private newlyBroken(
    m: RecordModel,
    fields: readonly FieldProps[],
    before: Values,
    after: Values,
    failures: readonly RuleFailure[],
    linked?: LinkedRecords,
  ): RuleFailure[] {
    const always = m.props.alwaysHold ?? [];
    if (!failures.some((x) => x.check !== undefined && always.includes(x.check))) return [...failures];
    const old = new Set(this.run(m, fields, before, linked).map((x) => x.check));
    const checks = readChecks(m.props, fields);
    const elements = m.definition.elements.filter((e) => e.kind === 'check');
    return failures.filter((x) => {
      if (x.check === undefined || !always.includes(x.check) || !old.has(x.check)) return true;
      const c = checks?.[elements.findIndex((e) => e.id === x.check)];
      return c !== undefined && furtherOff(c, fields, before, after);
    });
  }

  /** Run one model on record values; every failed check is a failure. */
  private run(m: RecordModel, fields: readonly FieldProps[], values: Values, linked?: LinkedRecords): RuleFailure[] {
    const input = this.inputOf(m, fields, values, linked);
    try {
      const r = this.engine.evaluate(m.definition, input, { asOf: this.clock.now().toISOString().slice(0, 10), allChecks: true });
      return (r.failedChecks ?? []).map((d) => ({
        model: m.id,
        message: d.message,
        ...(d.element !== undefined ? { check: d.element } : {}),
        ...(d.item !== undefined ? { item: d.item } : {}),
      }));
    } catch (e) {
      if (e instanceof EngineError) return [{ model: m.id, message: `${m.props.name} could not run: ${e.message}` }];
      throw e;
    }
  }

  private inputOf(m: RecordModel, fields: readonly FieldProps[], values: Values, linked?: LinkedRecords): Record<string, ValueJson> {
    const input = this.readInputs(m, fields, values, linked);
    for (const name of m.props.emptyIsZero ?? []) {
      if (!(name in input) || (input[name] !== null && input[name] !== '')) continue;
      const type = m.definition.elements.find((e) => e.kind === 'input' && e.name === name) as { type?: unknown } | undefined;
      input[name] = type?.type === 'money' ? { amount: '0', currency: null } : '0';
    }
    return input;
  }

  private readInputs(m: RecordModel, fields: readonly FieldProps[], values: Values, linked?: LinkedRecords): Record<string, ValueJson> {
    const input: Record<string, ValueJson> = {};
    for (const name of m.inputs) {
      const agg = m.aggregates.get(name);
      if (agg !== undefined) {
        input[name] = bySpec(agg.type, linked?.[asked('aggregate', agg.spec)]);
        continue;
      }
      const dayOf = m.props.days?.[name];
      if (dayOf !== undefined) {
        const day = linked?.[asked('day', dayOf)];
        input[name] = typeof day === 'string' ? day : null;
        continue;
      }
      const setting = m.props.settings?.[name];
      const rate = m.props.rates?.[name];
      if (setting !== undefined || rate !== undefined) {
        // A setting (text, a number as text, or on/off) or a rate (a decimal as text), filled by the caller.
        const v = linked?.[setting !== undefined ? asked('setting', setting) : asked('rate', rate)];
        input[name] = typeof v === 'string' || typeof v === 'boolean' ? v : null;
        continue;
      }
      const types = m.linked.get(name);
      if (types !== undefined) {
        // A linked record: its fields as the model asks for them; empty when not loaded or not linked.
        const rec = values[name] === undefined || values[name] === null ? null : ((linked?.[name] as Values | null | undefined) ?? null);
        input[name] = rec === null ? null : Object.fromEntries(Object.entries(types).map(([k, t]) => [k, bySpec(t, rec[k])]));
        continue;
      }
      input[name] = toEngine(
        fields.find((f) => f.key === name),
        values[name],
      );
    }
    return input;
  }
}

/**
 * Whether two record values are the same value: amounts compare by number and currency, so
 * "20.00 KES" and "20 KES" are the same; everything else compares as JSON.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  const x = a ?? null;
  const y = b ?? null;
  if (isAmount(x) && isAmount(y)) return x.currency === y.currency && plain(x.amount) === plain(y.amount);
  return JSON.stringify(x) === JSON.stringify(y);
}
const isAmount = (v: unknown): v is { amount: string; currency: string } =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as { amount?: unknown }).amount === 'string' &&
  typeof (v as { currency?: unknown }).currency === 'string';
/** A decimal string without trailing zeros: "20.50" -> "20.5", "-0.0" -> "0". */
function plain(d: string): string {
  let t = d.trim();
  if (t.includes('.')) t = t.replace(/0+$/, '').replace(/\.$/, '');
  return t === '-0' ? '0' : t;
}

/** Items after the ones whose outputs they need. Items in a circle (which the change pipeline refuses) keep their place. */
function inOrderOfNeed<T>(items: readonly T[], needs: (item: T) => readonly string[], gives: (item: T) => readonly string[]): T[] {
  const out: T[] = [];
  const seen = new Set<T>();
  const visit = (item: T): void => {
    if (seen.has(item)) return;
    seen.add(item);
    for (const other of items) if (other !== item && gives(other).some((name) => needs(item).includes(name))) visit(other);
    out.push(item);
  };
  items.forEach(visit);
  return out;
}

/**
 * An engine value as a record value of a field. Numbers stay exact text, as records store them;
 * a whole-number field refuses a fraction.
 */
function fromEngine(field: FieldProps, v: ValueJson): unknown {
  if (v === null) return null;
  // Nothing added up is 0 of no currency yet: the field's own, or else it stays empty.
  if (field.type === 'money' && typeof v === 'object' && 'currency' in v && v['currency'] === null)
    return field.currency !== undefined ? { amount: '0', currency: field.currency } : null;
  if (field.type === 'integer' && !(typeof v === 'string' && /^-?\d+$/.test(v)))
    throw new DomainError(
      'VALIDATION_FAILED',
      `The calculation gave ${JSON.stringify(v)} for "${field.label}", which is not a valid integer`,
      {
        field: field.key,
      },
    );
  return v;
}

/** The calendar day (YYYY-MM-DD) of an ISO instant in an IANA time zone; null when it is not one. */
export function dayIn(instant: unknown, timeZone: string): string | null {
  if (typeof instant !== 'string') return null;
  const t = new Date(instant);
  if (Number.isNaN(t.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(t);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Record values are stored in the engine's JSON conventions already; only absent becomes null. */
function toEngine(field: FieldProps | undefined, v: unknown): ValueJson {
  if (v === undefined || v === null || field === undefined) return null;
  if ((field.type === 'integer' || field.type === 'decimal') && typeof v === 'number') return String(v);
  return v as ValueJson;
}

/** A value of a linked record in the engine's conventions, by the type the model declares. */
function bySpec(t: unknown, v: unknown): ValueJson {
  if (v === undefined || v === null) return null;
  if (t !== null && typeof t === 'object' && 'record' in t) {
    // A record two links deep: only when loaded (an unloaded link is just its id).
    if (typeof v !== 'object' || Array.isArray(v)) return null;
    const rec = v as Record<string, unknown>;
    return Object.fromEntries(Object.entries((t as { record: Record<string, unknown> }).record).map(([k, s]) => [k, bySpec(s, rec[k])]));
  }
  if (t === 'number' && typeof v === 'number') return String(v);
  return v as ValueJson;
}

function rulesFailed(failures: readonly RuleFailure[]): DomainError {
  return new DomainError('VALIDATION_FAILED', failures.map((f) => f.message).join('; '), { failures: failures.map((f) => ({ ...f })) });
}
