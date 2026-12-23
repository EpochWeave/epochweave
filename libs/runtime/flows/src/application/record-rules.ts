import type { Engine, ModelDefinition, ModelElement, ValueJson } from '@ew/kernel';
import { EngineError } from '@ew/kernel';
import type { ResolvedComponent } from '@ew/platform/layering';
import { flowPropsSchema, modelPropsSchema, type FieldProps, type ModelProps } from '@ew/shared/contracts';
import { DomainError, systemClock, type Clock } from '@ew/shared/utils';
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
export type RoleCheck = (roles: readonly string[]) => Promise<boolean>;

type Values = Readonly<Record<string, unknown>>;

interface RecordModel {
  readonly id: string;
  readonly props: ModelProps;
  readonly definition: ModelDefinition;
  readonly inputs: readonly string[];
}

/**
 * The record rules of one workspace version: status flows and the validation models that run on
 * save and on transitions. Built from resolved metadata; holds no business logic of its own.
 */
export class RecordRules {
  private readonly flows = new Map<string, Flow[]>();
  private readonly models = new Map<string, RecordModel>();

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
        });
      }
    }
  }

  flowsOf(object: string): readonly Flow[] {
    return this.flows.get(object) ?? [];
  }

  /** New records start in each flow's initial state; nobody picks another one. Then save rules run. */
  prepareCreate(object: string, fields: readonly FieldProps[], values: Values): Record<string, unknown> {
    const out: Record<string, unknown> = { ...values };
    for (const f of this.flowsOf(object)) {
      const given = values[f.field];
      if (given !== undefined && given !== null && given !== f.initial)
        throw new DomainError('VALIDATION_FAILED', `New records start as "${f.initial}" in ${f.name}; move them on with a transition`, {
          field: f.field,
        });
      out[f.field] = f.initial;
    }
    this.assertValid(object, fields, out, 'save');
    return out;
  }

  /** Status fields change only through transitions. Save rules run on the record as it would be. */
  checkUpdate(object: string, fields: readonly FieldProps[], current: Values, changes: Values): void {
    for (const f of this.flowsOf(object)) {
      if (f.field in changes && changes[f.field] !== current[f.field])
        throw new DomainError('VALIDATION_FAILED', `Change "${f.field}" with a transition of ${f.name}, not by editing it`, {
          field: f.field,
        });
    }
    this.assertValid(object, fields, { ...current, ...changes }, 'save');
  }

  /** The transitions out of the record's current states, each with whether the caller may make it. */
  async options(object: string, fields: readonly FieldProps[], values: Values, holds: RoleCheck): Promise<TransitionOption[]> {
    const out: TransitionOption[] = [];
    for (const f of this.flowsOf(object)) {
      for (const t of transitionsFrom(f, values[f.field] as string | null | undefined)) {
        const reasons = await this.reasonsAgainst(object, fields, values, f, t, holds);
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
      const where = candidates.map((f) => `${f.field} is ${JSON.stringify(values[f.field] ?? null)}`).join(', ');
      throw new DomainError('CONFLICT', `"${event}" is not possible now (${where})`, { event });
    }
    if (more.length > 0)
      throw new DomainError('VALIDATION_FAILED', `"${event}" exists in several flows of ${object}; say which field`, { event });
    if (hit.t.roles && !(await holds(hit.t.roles)))
      throw new DomainError('FORBIDDEN', `Only ${hit.t.roles.join(', ')} can ${hit.t.label ?? event}`, { roles: [...hit.t.roles] });
    const failures = this.transitionFailures(object, fields, values, hit.f, hit.t);
    if (failures.length > 0) throw rulesFailed(failures);
    return { field: hit.f.field, event, from: hit.t.from, to: hit.t.target };
  }

  private async reasonsAgainst(
    object: string,
    fields: readonly FieldProps[],
    values: Values,
    f: Flow,
    t: Transition,
    holds: RoleCheck,
  ): Promise<string[]> {
    if (t.roles && !(await holds(t.roles))) return [`Only ${t.roles.join(', ')} can do this`];
    return this.transitionFailures(object, fields, values, f, t).map((x) => x.message);
  }

  /** The guard and the object's transition rules, run on the record as it will be after the move. */
  private transitionFailures(object: string, fields: readonly FieldProps[], values: Values, f: Flow, t: Transition): RuleFailure[] {
    const after = { ...values, [f.field]: t.target };
    const ids = new Set(this.rulesFor(object, 'transition').map((m) => m.id));
    if (t.guard !== undefined) ids.add(t.guard);
    return [...ids].flatMap((id) => {
      const m = this.models.get(id);
      return m ? this.run(m, fields, after) : [{ model: id, message: `The rule ${id} is missing` }];
    });
  }

  /** Validation models of an object that run on save or on transitions, in force today. */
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

  private assertValid(object: string, fields: readonly FieldProps[], values: Values, on: 'save'): void {
    const failures = this.rulesFor(object, on).flatMap((m) => this.run(m, fields, values));
    if (failures.length > 0) throw rulesFailed(failures);
  }

  /** Run one model on record values; every failed check is a failure. */
  private run(m: RecordModel, fields: readonly FieldProps[], values: Values): RuleFailure[] {
    const input: Record<string, ValueJson> = {};
    for (const name of m.inputs)
      input[name] = toEngine(
        fields.find((f) => f.key === name),
        values[name],
      );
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
}

/** Record values are stored in the engine's JSON conventions already; only absent becomes null. */
function toEngine(field: FieldProps | undefined, v: unknown): ValueJson {
  if (v === undefined || v === null || field === undefined) return null;
  if ((field.type === 'integer' || field.type === 'decimal') && typeof v === 'number') return String(v);
  return v as ValueJson;
}

function rulesFailed(failures: readonly RuleFailure[]): DomainError {
  return new DomainError('VALIDATION_FAILED', failures.map((f) => f.message).join('; '), { failures: failures.map((f) => ({ ...f })) });
}
