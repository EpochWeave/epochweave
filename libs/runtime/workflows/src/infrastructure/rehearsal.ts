import type { CommandContext } from '@ew/platform/commands';
import type { ResolvedComponent } from '@ew/platform/layering';
import { flowPropsSchema, type FieldProps, type WorkflowProps } from '@ew/shared/contracts';
import { DomainError, FixedClock, isDomainError, uuidv7, type Clock } from '@ew/shared/utils';
import type { RunStep, RunTrigger, WorkflowRun } from '../domain/run';
import { fieldsOf } from '../domain/variables';
import type { WorkflowEngineDeps } from './engine-deps';
import { Execution, Wait } from './execution';
import { Formulas } from './formulas';
import type { JournalEntry, RunRow, TaskRow } from './rows';
import { startScope } from './start-scope';

/** A run that never happened: what each step would have been given and would have done. */
export interface Rehearsal extends Pick<WorkflowRun, 'status' | 'trigger' | 'startedAt' | 'finishedAt' | 'error'> {
  readonly definition: WorkflowProps;
  readonly steps: readonly RunStep[];
  /** False when the condition of the start does not hold for what it was tried with, so that it would not run. */
  readonly starts: boolean;
}

/** Waits are passed over, so a workflow of many waits comes back to its beginning this often at most. */
const MOST_WAITS = 200;
const TRIED = 'workflow:custom.rehearsal';

type Values = Record<string, unknown>;
interface Rec {
  readonly id: string;
  readonly object: string;
  readonly version: number;
  readonly values: Values;
}

/** An answer or a request nobody gave, of the right kind. */
function example(type: string, today: string): unknown {
  switch (type) {
    case 'number':
      return '1';
    case 'money':
      return { amount: '1000', currency: 'KES' };
    case 'bool':
      return true;
    case 'date':
      return today;
    case 'datetime':
      return `${today}T09:00:00.000Z`;
    default:
      return 'Example';
  }
}

/** Reads are real; what would be saved is kept here, and read back by later steps as if it were. */
class Pretend {
  private readonly saved = new Map<string, Rec | null>();

  constructor(
    private readonly deps: WorkflowEngineDeps,
    private readonly components: ReadonlyMap<string, ResolvedComponent>,
  ) {}

  private async get(ctx: CommandContext, object: string, id: string): Promise<Rec> {
    const kept = this.saved.get(id);
    if (kept === null) throw new DomainError('NOT_FOUND', `No ${object} record ${id}`);
    return kept ?? ((await this.deps.execute(ctx, 'records.get', { object, id })) as Rec);
  }

  private keep(r: Rec): Rec {
    this.saved.set(r.id, r);
    return r;
  }

  /** As the record would hold them: exact numbers are text. */
  private held(values: Values): Values {
    return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'number' ? String(v) : v]));
  }

  private missing(fields: readonly FieldProps[], values: Values): string[] {
    const given = (f: FieldProps): boolean => values[f.key] !== null && values[f.key] !== undefined && values[f.key] !== '';
    // What the platform fills in, or takes from a link, is not the workflow's to give.
    const own = (f: FieldProps): boolean =>
      f.required === true && f.sequence === undefined && f.fillFrom === undefined && f.readOnly !== true && f.defaultValue === undefined;
    return fields.filter((f) => own(f) && !given(f)).map((f) => `${f.label} is required`);
  }

  private move(r: Rec, event: string): Rec {
    for (const c of this.components.values()) {
      const flow = c.type === 'flow' && c.props['object'] === r.object ? flowPropsSchema.safeParse(c.props).data : undefined;
      const at = flow && r.values[flow.field];
      const to = typeof at === 'string' ? flow?.states[at]?.on?.[event]?.target : undefined;
      if (flow && to !== undefined) return { ...r, version: r.version + 1, values: { ...r.values, [flow.field]: to } };
    }
    throw new DomainError('CONFLICT', `"${event}" is not a move from the stage this record is in`);
  }

  async execute(ctx: CommandContext, command: string, input: unknown): Promise<unknown> {
    const i = input as { object: string; id: string; values: Values; event: string };
    switch (command) {
      case 'records.get':
        return this.get(ctx, i.object, i.id);
      case 'records.list':
      case 'records.count':
      case 'records.groups':
        return this.deps.execute(ctx, command, input);
      case 'records.create': {
        await ctx.access.assertCanCreate(i.object);
        const fields = fieldsOf(this.components, i.object);
        const wrong = this.missing(fields, i.values);
        if (wrong.length > 0) throw new DomainError('VALIDATION_FAILED', wrong.join('; '));
        const empty = Object.fromEntries(fields.map((f) => [f.key, f.defaultValue === 'today' ? null : (f.defaultValue ?? null)]));
        return this.keep({ id: i.id, object: i.object, version: 1, values: { ...empty, ...this.held(i.values) } });
      }
      case 'records.update': {
        const r = await this.get(ctx, i.object, i.id);
        return this.keep({ ...r, object: i.object, version: r.version + 1, values: { ...r.values, ...this.held(i.values) } });
      }
      case 'records.transition':
        return this.keep(this.move({ ...(await this.get(ctx, i.object, i.id)), object: i.object }, i.event));
      case 'records.delete':
        this.saved.set(i.id, null);
        return null;
      default:
        // Any other command would do something, so it is only noted.
        return null;
    }
  }
}

/**
 * Go through a workflow as it is written, with the same execution as a real run. Records are read
 * for real, with the rights of whoever tries it. Nothing is saved, sent or asked: approvals are taken
 * as given, forms as filled in with examples, and waits as over.
 */
export async function rehearse(
  real: WorkflowEngineDeps,
  ctx: CommandContext,
  definition: WorkflowProps,
  recordIds: readonly string[],
  clock: Clock,
): Promise<Rehearsal> {
  const components = await real.components(ctx.tenantId);
  const now = new FixedClock(clock.now());
  const startedAt = now.now().toISOString();
  const today = startedAt.slice(0, 10);
  const pretend = new Pretend(real, components);
  const deps: WorkflowEngineDeps = {
    db: real.db,
    components: real.components,
    access: real.access,
    engine: real.engine,
    // Code is sandboxed and touches nothing, so it runs.
    ...(real.code ? { code: real.code } : {}),
    ...(real.moduleEvents ? { moduleEvents: real.moduleEvents } : {}),
    ...(real.peopleWith ? { peopleWith: real.peopleWith } : {}),
    execute: (c, command, input) => pretend.execute(c, command, input),
    extension: () => Promise.resolve({}),
    http: () => Promise.resolve({ status: 200, ok: true, body: {} }),
    connector: () => Promise.resolve({ ok: true, status: 200, data: {} }),
    write: () => Promise.resolve('Example of a text the AI model would write.'),
    answer: (_tenant, _actor, { questions }) =>
      Promise.resolve(Object.fromEntries(questions.map((q) => [q.key, q.choices?.[0]?.id ?? example(q.type, today)]))),
    email: () => Promise.resolve({ messageId: 'not-sent' }),
    notify: async (tenant, { people, roles }) =>
      new Set([...people, ...(roles.length > 0 ? ((await real.peopleWith?.(tenant, roles)) ?? []) : [])]).size,
    document: (_tenant, _actor, document) =>
      Promise.resolve({ name: `${document.split('.').at(-1) ?? 'document'}.pdf`, bytes: new Uint8Array() }),
  };

  const steps = new Map<string, RunStep>();
  const journal = new Map<string, JournalEntry>();
  const tasks = new Map<string, TaskRow>();
  const formulas = new Formulas(real.engine, now);
  const trigger = await startOf(real, ctx, definition, recordIds, today);
  const run: RunRow = {
    id: uuidv7(),
    tenant_id: ctx.tenantId,
    workflow: TRIED,
    definition,
    trigger,
    actor: ctx.actor,
    depth: 1,
    status: 'running',
    wake_at: null,
    attempts: 0,
    error: null,
    started_at: now.now(),
    updated_at: now.now(),
    finished_at: null,
  };
  const parts = {
    deps,
    clock: now,
    formulas,
    journal: {
      record: (
        _run: RunRow,
        path: string,
        status: JournalEntry['status'],
        output: unknown,
        wakeAt?: Date,
        seen: { input?: unknown; error?: unknown } = {},
      ) => {
        journal.set(path, { status, output, wake_at: wakeAt ?? null });
        const before = steps.get(path);
        const input = seen.input ?? before?.input;
        steps.set(path, {
          path,
          status,
          output,
          ...(input !== undefined ? { input } : {}),
          ...(seen.error !== undefined ? { error: seen.error as NonNullable<RunStep['error']> } : {}),
          startedAt: before?.startedAt ?? now.now().toISOString(),
          at: now.now().toISOString(),
        });
        return Promise.resolve();
      },
      // Whose turn it really is stays as it was: this one takes nobody's.
      takeTurn: (_run: RunRow, _path: string, _step: string, next: (last: string | undefined) => string) =>
        Promise.resolve(next(undefined)),
    },
    tasks: {
      at: (_run: RunRow, path: string) => Promise.resolve(tasks.get(path)),
      create: (_run: RunRow, path: string, t: Omit<TaskRow, 'id' | 'run_id' | 'path' | 'status' | 'result' | 'created_at'>) => {
        const by = ctx.actor.type === 'user' ? ctx.actor.id : '';
        const result: Record<string, unknown> =
          t.kind === 'approval'
            ? { decision: 'approved', comment: '', decidedBy: by }
            : { ...Object.fromEntries((t.fields ?? []).map((f) => [f.key, example(f.type, today)])), submittedBy: by };
        tasks.set(path, { ...t, id: path, run_id: run.id, path, status: 'done', result, created_at: now.now() });
        return Promise.resolve();
      },
      expire: () => Promise.resolve(),
    },
  };

  const over = (status: 'completed' | 'failed', starts: boolean, error?: WorkflowRun['error']): Rehearsal => ({
    status,
    trigger,
    definition,
    startedAt,
    finishedAt: now.now().toISOString(),
    ...(error ? { error } : {}),
    steps: [...steps.values()],
    starts,
  });
  const condition = 'condition' in definition.trigger ? definition.trigger.condition : undefined;
  let exec = new Execution(parts, run, journal, components);
  try {
    if (condition !== undefined && (await formulas.evaluate(condition, startScope(run, components, today, exec.links()))) !== true)
      return over('completed', false);
    for (let waits = 0; ; waits += 1) {
      try {
        await exec.steps(definition.steps, '', startScope(run, components, formulas.today(), exec.links()));
        return over('completed', true);
      } catch (e) {
        if (!(e instanceof Wait)) throw e;
        if (waits >= MOST_WAITS) throw new DomainError('CONFLICT', 'It waits too often to be tried');
        // The time it waits for has come. An answer it waits for is there already.
        if (e.until && e.until > now.now() && ![...tasks.values()].some((t) => t.path === exec.current)) now.set(e.until);
        exec = new Execution(parts, run, journal, components);
      }
    }
  } catch (e) {
    if (!isDomainError(e)) throw e;
    await exec.failed({ code: e.code, message: e.message, ...(Object.keys(e.details).length > 0 ? { details: e.details } : {}) });
    return over('failed', true, { ...(exec.current !== undefined ? { step: exec.current } : {}), code: e.code, message: e.message });
  }
}

/** What the workflow would start with: the records it is tried on, else the latest one, and examples of what others would send. */
async function startOf(
  deps: WorkflowEngineDeps,
  ctx: CommandContext,
  { trigger: t }: WorkflowProps,
  recordIds: readonly string[],
  today: string,
): Promise<RunTrigger> {
  switch (t.type) {
    case 'manual':
    case 'recordEvent': {
      const { object } = t;
      if (object === undefined) return { type: t.type, record: null };
      const read = async (id: string): Promise<Values> => {
        const r = (await deps.execute(ctx, 'records.get', { object, id })) as Rec;
        return { ...r.values, id: r.id };
      };
      const latest = async (): Promise<string[]> => {
        const page = (await deps.execute(ctx, 'records.list', {
          object,
          limit: 1,
          sort: [{ field: 'createdAt', direction: 'desc' }],
        })) as { records: Rec[] };
        return page.records.map((r) => r.id);
      };
      const ids = recordIds.length > 0 ? recordIds : await latest();
      const records = await Promise.all(ids.map(read));
      const [record] = records;
      if (!record) throw new DomainError('NOT_FOUND', 'There is no record to try it with yet. Make one first.');
      if (t.type === 'manual')
        return t.many === true ? { type: 'manual', object, record: null, records } : { type: 'manual', object, record };
      return { type: 'recordEvent', object, event: t.event, record, before: t.event === 'updated' ? record : null };
    }
    case 'schedule':
      return { type: 'schedule', scheduledAt: `${today}T00:00:00.000Z` };
    case 'webhook':
    case 'connector':
      return { type: t.type, payload: Object.fromEntries(Object.entries(t.fields).map(([k, type]) => [k, example(type, today)])) };
    case 'moduleEvent': {
      const contract = deps.moduleEvents?.find((e) => `${e.type}@${String(e.version)}` === t.event);
      if (!contract) throw new DomainError('NOT_FOUND', `No installed module reports ${t.event}`);
      return {
        type: 'moduleEvent',
        event: t.event,
        eventFields: contract.payload,
        payload: Object.fromEntries(Object.entries(contract.payload).map(([k, type]) => [k, example(type, today)])),
      };
    }
  }
}
