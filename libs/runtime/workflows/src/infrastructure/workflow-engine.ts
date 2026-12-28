import { sql } from 'kysely';
import type { Engine, ModelDefinition, ValueJson } from '@ew/kernel';
import type { CommandAccess, CommandContext } from '@ew/platform/commands';
import type { EventHandler } from '@ew/platform/events';
import type { ResolvedComponent } from '@ew/platform/layering';
import { jsonb, type Query, type TableRow, type TenantDatabase } from '@ew/platform/tenancy';
import {
  APPROVAL_OUTPUT_TYPE,
  expressionModel,
  FORM_FIELD_ENGINE_TYPE,
  groupsOutputType,
  type GroupsStepShape,
  recordEngineType,
  workflowPropsSchema,
  type Actor,
  type EngineType,
  type FieldProps,
  type WorkflowProps,
  type WorkflowStep,
  type WorkflowValue,
  eventEngineType,
  parseModuleEventRef,
  type EventFieldType,
  type ModuleEventContract,
} from '@ew/shared/contracts';
import { DomainError, isDomainError, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { addDuration, resolveValue, stableUuid } from '../domain/values';

/** Workflows that start workflows stop at this depth. */
export const MAX_DEPTH = 5;
/** Retries for infrastructure failures (database, network) before a run fails. */
const MAX_ATTEMPTS = 10;
const LEASE_MS = 120_000;
const MAX_ITEMS = 100;

export interface WorkflowEngineDeps {
  readonly db: TenantDatabase;
  /** Runs commands as the run's actor (the command bus). */
  readonly execute: (ctx: CommandContext, command: string, input: unknown) => Promise<unknown>;
  /** Access checks for an actor in a workspace. */
  readonly access: (tenantId: string, actor: Actor) => CommandAccess;
  /** The workspace's resolved metadata. */
  readonly components: (tenantId: string) => Promise<ReadonlyMap<string, ResolvedComponent>>;
  readonly engine: Engine;
  readonly clock?: Clock;
  /** Runs code steps (sandboxed JavaScript). Without it code steps fail. */
  readonly code?: { run(source: string, input: unknown, limits: { timeoutMs: number }): Promise<unknown> };
  /** Every module event the platform knows (from the registry). Without it module events start nothing. */
  readonly moduleEvents?: readonly ModuleEventContract[];
  /** Runs extension steps of installed modules. Without it extension steps fail. */
  readonly extension?: (ctx: CommandContext, ref: string, input: unknown) => Promise<unknown>;
  /** Calls a web API connection of the workspace. Without it httpRequest steps fail. */
  readonly http?: (
    tenantId: string,
    connection: string,
    call: {
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      path: string;
      query?: Record<string, string>;
      headers?: Record<string, string>;
      body?: unknown;
      idempotencyKey?: string;
    },
  ) => Promise<{ status: number; ok: boolean; body: unknown }>;
  /**
   * Told when an approval or form is assigned (once, when the task is created) and when someone
   * answers it, after the answer is saved. Failures are the listener's; they never fail a run.
   */
  readonly taskEvents?: {
    assigned(tenantId: string, task: TaskView): Promise<void>;
    decided(tenantId: string, task: TaskView): Promise<void>;
  };
  /**
   * Runs an action of a connector connection (ADR 0038), retried with the same idempotency key.
   * Without it connectorAction steps fail.
   */
  readonly connector?: (
    tenantId: string,
    connection: string,
    action: string,
    input: Record<string, unknown>,
    idempotencyKey: string,
    /** The connector and version the step was made with (ADR 0040); without it the newest. */
    pin?: { connector?: string; version?: string },
  ) => Promise<{ ok: boolean; status: number; data: unknown; error?: string }>;
  /** Writes text with the workspace's model, as the run's actor. Without it aiAgent steps fail. */
  readonly write?: (tenantId: string, actor: Actor, request: { instructions: string; input: unknown; maxWords: number }) => Promise<string>;
  /** Sends email through an SMTP connection. Without it sendEmail steps fail. */
  readonly email?: (
    tenantId: string,
    connection: string,
    msg: {
      to: string[];
      cc?: string[];
      subject: string;
      text: string;
      html?: string;
      messageId?: string;
      attachments?: { name: string; bytes: Uint8Array }[];
    },
  ) => Promise<{ messageId: string }>;
  /** Makes a document of a record with the actor's rights (ADR 0047). Without it documents cannot be attached. */
  readonly document?: (tenantId: string, actor: Actor, document: string, recordId: string) => Promise<{ name: string; bytes: Uint8Array }>;
}

export type RunStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';

export interface RunTrigger {
  readonly type: 'recordEvent' | 'manual' | 'schedule' | 'webhook' | 'moduleEvent' | 'connector';
  /** moduleEvent: the declared payload fields and their types. */
  readonly eventFields?: Readonly<Record<string, EventFieldType>>;
  /** schedule: the time the run was due. */
  readonly scheduledAt?: string;
  /** webhook and connector: the declared fields of the request body or item. */
  readonly payload?: Record<string, unknown>;
  readonly event?: string;
  readonly object?: string;
  /** The record as it was when the run started (values plus id). */
  readonly record?: Record<string, unknown> | null;
  readonly before?: Record<string, unknown> | null;
}

export interface WorkflowRun {
  readonly id: string;
  readonly workflow: string;
  readonly status: RunStatus;
  readonly trigger: RunTrigger;
  readonly actor: Actor;
  readonly depth: number;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly wakeAt?: string;
  readonly error?: { readonly step?: string; readonly code: string; readonly message: string };
}

/** A run with the record that started it, when there is one, for lists of runs. */
export interface RunView extends WorkflowRun {
  readonly about?: { readonly object: string; readonly id: string; readonly label: string };
}

/** How one workflow is doing: its last run, and what ran since a moment. */
export interface WorkflowActivity {
  readonly workflow: string;
  readonly last?: { readonly id: string; readonly status: RunStatus; readonly startedAt: string; readonly message?: string };
  readonly runs: number;
  readonly failed: number;
}

/** One journal entry of a run, as the run inspector shows it (ADR 0041). */
export interface RunStep {
  /** The step's id; inside a branch `branch/1/step`, inside a loop `loop[2]/step`. */
  readonly path: string;
  readonly status: 'started' | 'waiting' | 'done' | 'failed';
  readonly output: unknown;
  /** What the step was given, its formulas worked out (runs before ADR 0041 have none). */
  readonly input?: unknown;
  readonly error?: { readonly code: string; readonly message: string; readonly details?: unknown };
  readonly startedAt?: string;
  readonly at: string;
}

/** Inputs larger than this are kept as a note, so one step cannot fill the journal. */
const MAX_INPUT_BYTES = 64 * 1024;
function capped(input: unknown): unknown {
  const text = JSON.stringify(input ?? null);
  return text.length > MAX_INPUT_BYTES ? { truncated: true, size: text.length, start: text.slice(0, 2000) } : input;
}

export interface WorkflowTask {
  readonly id: string;
  readonly runId: string;
  readonly kind: 'approval' | 'form';
  readonly title: string;
  readonly description?: unknown;
  readonly roles: readonly string[];
  readonly users: readonly string[];
  readonly fields?: readonly { key: string; label: string; type: string; required?: boolean }[];
  readonly status: 'open' | 'done' | 'expired' | 'cancelled';
  readonly result?: Record<string, unknown>;
  readonly createdAt: string;
  readonly dueAt?: string;
}

/** A task with what it is about, for Approvals and notifications. */
export interface TaskView extends WorkflowTask {
  readonly workflow: { readonly id: string; readonly name: string };
  /** The record that started the run, when there is one. */
  readonly about?: { readonly object: string; readonly id: string; readonly label: string };
  /** The person whose run asked (the run's actor). */
  readonly askedBy?: Actor;
  readonly decidedBy?: Actor;
  readonly decidedAt?: string;
  /** The viewer may answer it now. */
  readonly canAnswer: boolean;
}

/** Which tasks Approvals lists (spec workspace-start section 3). */
export type TaskFilter = 'open' | 'waiting' | 'forms' | 'asked' | 'decided';

interface RunRow {
  id: string;
  tenant_id: string;
  workflow: string;
  definition: WorkflowProps;
  trigger: RunTrigger;
  actor: Actor;
  depth: number;
  status: RunStatus;
  wake_at: Date | null;
  attempts: number;
  error: WorkflowRun['error'] | null;
  started_at: Date;
  finished_at: Date | null;
}

interface JournalEntry {
  status: 'started' | 'waiting' | 'done' | 'failed';
  output: unknown;
  wake_at: Date | null;
}

/** A document to attach: which layout, and of which record. */
interface EmailAttachment {
  readonly document: string;
  readonly record: WorkflowValue;
}

interface TaskRow {
  id: string;
  run_id: string;
  path: string;
  kind: 'approval' | 'form';
  title: string;
  description: unknown;
  roles: string[];
  users: string[];
  fields: WorkflowTask['fields'] | null;
  status: WorkflowTask['status'];
  result: Record<string, unknown> | null;
  created_at: Date;
  due_at: Date | null;
}

/** Not a failure: a run stops here and continues when woken (at `until`, or when a task is answered). */
class Wait extends Error {
  constructor(readonly until: Date | undefined) {
    super('waiting');
  }
}

// The JSON columns hold what this engine wrote, so their shapes are the engine's own types.
const asRun = (r: TableRow<'ew.workflow_runs'>): RunRow => r as unknown as RunRow;
const asTask = (r: TableRow<'ew.workflow_tasks'>): TaskRow => r as unknown as TaskRow;

const toRun = (r: RunRow): WorkflowRun => ({
  id: r.id,
  workflow: r.workflow,
  status: r.status,
  trigger: r.trigger,
  actor: r.actor,
  depth: r.depth,
  startedAt: new Date(r.started_at).toISOString(),
  ...(r.finished_at ? { finishedAt: new Date(r.finished_at).toISOString() } : {}),
  ...(r.wake_at ? { wakeAt: new Date(r.wake_at).toISOString() } : {}),
  ...(r.error ? { error: r.error } : {}),
});

const toTask = (r: TaskRow): WorkflowTask => ({
  id: r.id,
  runId: r.run_id,
  kind: r.kind,
  title: r.title,
  ...(r.description !== null && r.description !== undefined ? { description: r.description } : {}),
  roles: r.roles,
  users: r.users,
  ...(r.fields ? { fields: r.fields } : {}),
  status: r.status,
  ...(r.result ? { result: r.result } : {}),
  createdAt: new Date(r.created_at).toISOString(),
  ...(r.due_at ? { dueAt: new Date(r.due_at).toISOString() } : {}),
});

const personOf = (a: Actor): string | undefined => (a.type === 'user' ? a.id : a.type === 'agent' ? a.onBehalfOf : undefined);

/** Runs a person caused, themselves or through their agent (the runs table as `r`). */
const causedBy = (person: string) =>
  sql<boolean>`((r.actor->>'type' = 'user' AND r.actor->>'id' = ${person}) OR r.actor->>'onBehalfOf' = ${person})`;

/**
 * Durable workflows on Postgres. A run replays its steps from the start each time it is woken:
 * steps already in the journal return their recorded output instead of running again, so a run
 * survives restarts and deploys. Side effects are safe to replay: creates use an id derived from
 * the run and step, updates and transitions are skipped when the record moved on since the step
 * started. Plain command steps run at least once.
 */
export class WorkflowEngine {
  private readonly clock: Clock;

  constructor(private readonly deps: WorkflowEngineDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  // ---------------------------------------------------------------- starting runs

  /** Start a run. Pass the caller's transaction to start it atomically with something else. */
  async start(
    tenantId: string,
    input: { workflow: string; definition: WorkflowProps; trigger: RunTrigger; actor: Actor; depth: number },
    q?: Query,
  ): Promise<string> {
    const id = uuidv7();
    const now = this.clock.now();
    const tooDeep = input.depth > MAX_DEPTH;
    const insert = (tx: Query) =>
      tx
        .insertInto('ew.workflow_runs')
        .values({
          id,
          tenant_id: tenantId,
          workflow: input.workflow,
          definition: jsonb(input.definition),
          trigger: jsonb(input.trigger),
          actor: jsonb(input.actor),
          depth: input.depth,
          status: tooDeep ? 'failed' : 'running',
          error: tooDeep
            ? jsonb({ code: 'LIMIT', message: `Workflows started each other ${String(MAX_DEPTH)} levels deep; stopped to prevent a loop` })
            : null,
          started_at: now,
          updated_at: now,
          finished_at: tooDeep ? now : null,
        })
        .execute();
    if (q) await insert(q);
    else await this.deps.db.tx(tenantId, insert);
    return id;
  }

  /** Start a workflow with a manual trigger, as the caller, optionally on one record. */
  async startManually(ctx: CommandContext, workflowId: string, recordId?: string): Promise<string> {
    const components = await this.deps.components(ctx.tenantId);
    const comp = components.get(workflowId);
    const def = comp?.type === 'workflow' ? workflowPropsSchema.safeParse(comp.props) : undefined;
    if (!def?.success) throw new DomainError('NOT_FOUND', `No workflow ${workflowId}`);
    if (def.data.trigger.type !== 'manual')
      throw new DomainError('VALIDATION_FAILED', `${def.data.name} starts on its own; it cannot be started by hand`);
    if (def.data.enabled === false) throw new DomainError('CONFLICT', `${def.data.name} is switched off`);
    const object = def.data.trigger.object;
    let record: Record<string, unknown> | null = null;
    if (object !== undefined) {
      if (recordId === undefined)
        throw new DomainError('VALIDATION_FAILED', `${def.data.name} runs on a ${object} record; say which`, { field: 'recordId' });
      const r = (await this.deps.execute(ctx, 'records.get', { object, id: recordId })) as { id: string; values: Record<string, unknown> };
      record = { ...r.values, id: r.id };
    }
    return this.start(ctx.tenantId, {
      workflow: workflowId,
      definition: def.data,
      trigger: { type: 'manual', ...(object !== undefined ? { object } : {}), record },
      actor: stripVia(ctx.actor),
      depth: (ctx.actor.type === 'user' || ctx.actor.type === 'agent' ? (ctx.actor.via?.depth ?? 0) : 0) + 1,
    });
  }

  /**
   * Event handlers that start the workflows listening to record events. They run in the event's
   * inbox transaction, so each event starts its runs exactly once.
   */
  triggerHandlers(): EventHandler[] {
    return (['created', 'updated', 'deleted', 'restored', 'transitioned'] as const).map((event) => ({
      name: `workflows.start.${event}`,
      type: `record.${event}`,
      version: 1,
      handle: async (e, q) => {
        const p = e.payload as {
          object: string;
          id: string;
          before: Record<string, unknown> | null;
          after: Record<string, unknown> | null;
          transition?: { event: string; to: string };
        };
        const actor = e.actor;
        if (actor.type !== 'user' && actor.type !== 'agent') return; // nobody to act as
        const components = await this.deps.components(e.tenantId);
        for (const c of components.values()) {
          if (c.type !== 'workflow') continue;
          const def = workflowPropsSchema.safeParse(c.props);
          if (!def.success || def.data.enabled === false) continue;
          const t = def.data.trigger;
          if (t.type !== 'recordEvent' || t.object !== p.object || t.event !== event) continue;
          if (t.transitionEvent !== undefined && p.transition?.event !== t.transitionEvent) continue;
          if (t.toState !== undefined && p.transition?.to !== t.toState) continue;
          const record = p.after ? { ...p.after, id: p.id } : null;
          const before = p.before ? { ...p.before, id: p.id } : null;
          if (t.condition !== undefined) {
            const fields = fieldsOf(components, p.object);
            const scope = new Scope(
              { today: 'date', record: recordEngineType(fields), ...(event === 'updated' ? { before: recordEngineType(fields) } : {}) },
              { today: this.today(), record: record ?? before, before },
            );
            if ((await this.evaluate(t.condition, scope)) !== true) continue;
          }
          await this.start(
            e.tenantId,
            {
              workflow: c.id,
              definition: def.data,
              trigger: { type: 'recordEvent', event, object: p.object, record: record ?? before, before },
              actor: stripVia(actor),
              depth: (actor.via?.depth ?? 0) + 1,
            },
            q,
          );
        }
      },
    }));
  }

  /** Whether a trigger condition holds for a payload of declared fields (connector triggers). */
  async payloadHolds(
    condition: string,
    fields: Readonly<Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE>>,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    const scope = new Scope(
      { today: 'date', payload: { record: Object.fromEntries(Object.entries(fields).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])) } },
      { today: this.today(), payload },
    );
    return (await this.evaluate(condition, scope)) === true;
  }

  /**
   * Event handlers that start workflows listening to module events: one per event contract the
   * platform knows. A workspace's workflow starts only if it names that exact event and version.
   */
  moduleEventHandlers(): EventHandler[] {
    return (this.deps.moduleEvents ?? []).map((contract) => {
      const ref = `${contract.type}@${String(contract.version)}`;
      return {
        name: `workflows.start.module.${ref}`,
        type: contract.type,
        version: contract.version,
        handle: async (e, q) => {
          const actor = e.actor;
          if (actor.type !== 'user' && actor.type !== 'agent') return;
          const components = await this.deps.components(e.tenantId);
          for (const c of components.values()) {
            if (c.type !== 'workflow') continue;
            const def = workflowPropsSchema.safeParse(c.props);
            if (!def.success || def.data.enabled === false) continue;
            const t = def.data.trigger;
            if (t.type !== 'moduleEvent' || t.event !== ref) continue;
            if (t.condition !== undefined) {
              const scope = new Scope(
                { today: 'date', event: eventEngineType(contract.payload) },
                { today: this.today(), event: e.payload },
              );
              if ((await this.evaluate(t.condition, scope)) !== true) continue;
            }
            await this.start(
              e.tenantId,
              {
                workflow: c.id,
                definition: def.data,
                trigger: { type: 'moduleEvent', event: ref, payload: e.payload, eventFields: contract.payload },
                actor: stripVia(actor),
                depth: (actor.via?.depth ?? 0) + 1,
              },
              q,
            );
          }
        },
      };
    });
  }

  // ---------------------------------------------------------------- running

  /**
   * Run every run that is due (new, woken by a task, or past its wake time), up to `limit`.
   * Safe in several processes: each run is leased to one of them.
   */
  async tick(limit = 20): Promise<{ ran: number }> {
    const now = this.clock.now();
    const q = this.deps.db.ownerDb;
    const due = q
      .selectFrom('ew.workflow_runs')
      .select('id')
      .where((eb) =>
        eb.or([
          eb.and([eb('status', '=', 'running'), eb.or([eb('wake_at', 'is', null), eb('wake_at', '<=', now)])]),
          eb.and([eb('status', '=', 'waiting'), eb('wake_at', '<=', now)]),
        ]),
      )
      .where((eb) => eb.or([eb('lease_until', 'is', null), eb('lease_until', '<', now)]))
      // A suspended workspace's runs wait until it is restored (ADR 0031).
      .where('tenant_id', 'not in', q.selectFrom('ew.tenants').select('id').where('suspended_at', 'is not', null))
      .orderBy('updated_at')
      .limit(limit)
      .forUpdate()
      .skipLocked();
    const claimed = (
      await q
        .updateTable('ew.workflow_runs')
        .set({ lease_until: new Date(now.getTime() + LEASE_MS), wake_requested: false })
        .where('id', 'in', due)
        .returningAll()
        .execute()
    ).map(asRun);
    for (const r of claimed) await this.execute(r);
    return { ran: claimed.length };
  }

  private async execute(run: RunRow): Promise<void> {
    const rows = await this.deps.db.tx(run.tenant_id, (q) =>
      q.selectFrom('ew.workflow_journal').select(['path', 'status', 'output', 'wake_at']).where('run_id', '=', run.id).execute(),
    );
    const journal = new Map(rows.map((r) => [r.path, { ...r, status: r.status as JournalEntry['status'] }]));
    const components = await this.deps.components(run.tenant_id);
    const t = run.trigger;
    const recordType = t.object !== undefined ? recordEngineType(fieldsOf(components, t.object)) : undefined;
    const dt = run.definition.trigger;
    const payloadType: EngineType | undefined =
      dt.type === 'webhook' || dt.type === 'connector'
        ? { record: Object.fromEntries(Object.entries(dt.fields).map(([k, ty]) => [k, FORM_FIELD_ENGINE_TYPE[ty]])) }
        : undefined;
    const eventType = t.type === 'moduleEvent' && t.eventFields ? eventEngineType(t.eventFields) : undefined;
    const scope = new Scope(
      {
        today: 'date',
        ...(recordType && t.record !== undefined ? { record: recordType } : {}),
        ...(recordType && t.before ? { before: recordType } : {}),
        ...(t.type === 'schedule' ? { scheduledAt: 'text' } : {}),
        ...(payloadType ? { payload: payloadType } : {}),
        ...(eventType ? { event: eventType } : {}),
      },
      {
        event: eventType ? (t.payload ?? null) : null,
        today: this.today(),
        record: t.record ?? null,
        before: t.before ?? null,
        scheduledAt: t.scheduledAt ?? null,
        payload: t.payload ?? null,
      },
    );
    const exec = new Execution(this, run, journal, components);
    try {
      await exec.steps(run.definition.steps, '', scope);
      await this.finish(run, 'completed');
    } catch (e) {
      if (e instanceof Wait) await this.pause(run, e.until);
      else if (isDomainError(e)) {
        await exec.failed({
          code: e.code,
          message: e.message,
          ...(Object.keys(e.details).length > 0 ? { details: e.details } : {}),
        });
        await this.finish(run, 'failed', {
          ...(exec.current !== undefined ? { step: exec.current } : {}),
          code: e.code,
          message: e.message,
        });
      } else await this.retry(run, e, exec);
    }
  }

  private async finish(run: RunRow, status: 'completed' | 'failed', error?: WorkflowRun['error']): Promise<void> {
    const now = this.clock.now();
    await this.deps.db.tx(run.tenant_id, (q) =>
      q
        .updateTable('ew.workflow_runs')
        .set({ status, error: error ? jsonb(error) : null, finished_at: now, updated_at: now, lease_until: null, wake_at: null })
        .where('id', '=', run.id)
        .where('status', '<>', 'cancelled')
        .execute(),
    );
  }

  /** Wait; a task answered while this run was executing wakes it again at once. */
  private async pause(run: RunRow, until: Date | undefined): Promise<void> {
    const wakeAt = until ?? null;
    await this.deps.db.tx(run.tenant_id, (q) =>
      q
        .updateTable('ew.workflow_runs')
        .set((eb) => ({
          status: eb.case().when('wake_requested', '=', true).then('running').else('waiting').end(),
          wake_at: sql<Date | null>`CASE WHEN wake_requested THEN NULL ELSE ${wakeAt}::timestamptz END`,
          wake_requested: false,
          lease_until: null,
          attempts: 0,
          updated_at: this.clock.now(),
        }))
        .where('id', '=', run.id)
        .where('status', '<>', 'cancelled')
        .execute(),
    );
  }

  private async retry(run: RunRow, e: unknown, exec?: Execution): Promise<void> {
    const attempts = run.attempts + 1;
    const message = e instanceof Error ? e.message : String(e);
    if (attempts >= MAX_ATTEMPTS) {
      const error = { code: 'INTERNAL', message: `Gave up after ${attempts} attempts: ${message}` };
      await exec?.failed(error);
      await this.finish(run, 'failed', { ...(exec?.current !== undefined ? { step: exec.current } : {}), ...error });
      return;
    }
    const wake = new Date(this.clock.now().getTime() + Math.min(2 ** attempts * 1000, 600_000));
    await this.deps.db.tx(run.tenant_id, (q) =>
      q
        .updateTable('ew.workflow_runs')
        .set({
          status: 'running',
          attempts,
          wake_at: wake,
          lease_until: null,
          error: jsonb({ code: 'RETRYING', message }),
          updated_at: this.clock.now(),
        })
        .where('id', '=', run.id)
        .where('status', '<>', 'cancelled')
        .execute(),
    );
  }

  /** @internal */
  today(): string {
    return this.clock.now().toISOString().slice(0, 10);
  }

  /** @internal */
  now(): Date {
    return this.clock.now();
  }

  /** @internal Evaluate a formula with the variables in scope. */
  evaluate(formula: string, scope: Scope): Promise<unknown> {
    const { model, output } = expressionModel(formula, scope.types);
    try {
      const r = this.deps.engine.evaluate(
        model as unknown as ModelDefinition,
        Object.fromEntries(Object.keys(scope.types).map((k) => [k, (scope.values[k] ?? null) as ValueJson])),
        {
          asOf: this.today(),
        },
      );
      return Promise.resolve(r.outputs[output] ?? null);
    } catch (e) {
      return Promise.reject(
        new DomainError('VALIDATION_FAILED', `The formula ${formula} failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }
  }

  /** @internal The engine type of a formula in a scope (undefined if it does not check). */
  typeOf(formula: string, scope: Scope): EngineType | undefined {
    const { model, output } = expressionModel(formula, scope.types);
    const r = this.deps.engine.check(model as unknown as ModelDefinition);
    return r.valid ? (r.types?.[output] as EngineType | undefined) : undefined;
  }

  /** @internal */
  get internals(): WorkflowEngineDeps {
    return this.deps;
  }

  // ---------------------------------------------------------------- people

  /**
   * Tasks for Approvals. open: every open task the actor may answer (the badge). waiting: open
   * approvals they may answer. forms: open forms they may answer. asked: open tasks on runs they
   * started. decided: tasks they answered or that were answered on their runs, newest first.
   */
  async tasks(ctx: CommandContext, filter: TaskFilter = 'open'): Promise<TaskView[]> {
    const person = personOf(ctx.actor);
    const rows = await this.deps.db.tx(ctx.tenantId, (q) => {
      let query = q
        .selectFrom('ew.workflow_tasks as t')
        .innerJoin('ew.workflow_runs as r', 'r.id', 't.run_id')
        .selectAll('t')
        .select(['r.workflow as run_workflow', 'r.definition as run_definition', 'r.trigger as run_trigger', 'r.actor as run_actor']);
      const mineRun = causedBy(person ?? '');
      if (filter === 'decided') {
        const mineAnswer = sql<boolean>`(t.decided_by->>'id' = ${person ?? ''} OR t.decided_by->>'onBehalfOf' = ${person ?? ''})`;
        query = query.where('t.status', '=', 'done').where((eb) => eb.or([eb(mineAnswer, '=', true), eb(mineRun, '=', true)]));
        return query.orderBy('t.decided_at', 'desc').limit(100).execute();
      }
      query = query.where('t.status', '=', 'open');
      if (filter === 'waiting') query = query.where('t.kind', '=', 'approval');
      if (filter === 'forms') query = query.where('t.kind', '=', 'form');
      if (filter === 'asked') query = query.where(mineRun, '=', true);
      return query.orderBy('t.created_at').limit(500).execute();
    });
    if (person === undefined) return [];
    const components = await this.deps.components(ctx.tenantId);
    const out: TaskView[] = [];
    for (const r of rows) {
      const task = asTask(r);
      const canAnswer = task.status === 'open' && (await this.mayAnswer(ctx, task));
      if ((filter === 'open' || filter === 'waiting' || filter === 'forms') && !canAnswer) continue;
      out.push(this.view(task, r, components, canAnswer));
    }
    return out;
  }

  /**
   * Open tasks on one record, for its record page: those the actor may answer, and the others so
   * readers see what the record waits on. The caller checks the actor may read the record.
   */
  async tasksFor(ctx: CommandContext, object: string, recordId: string): Promise<TaskView[]> {
    const rows = await this.deps.db.tx(ctx.tenantId, (q) =>
      q
        .selectFrom('ew.workflow_tasks as t')
        .innerJoin('ew.workflow_runs as r', 'r.id', 't.run_id')
        .selectAll('t')
        .select(['r.workflow as run_workflow', 'r.definition as run_definition', 'r.trigger as run_trigger', 'r.actor as run_actor'])
        .where('t.status', '=', 'open')
        .where(sql<string>`r.trigger->>'object'`, '=', object)
        .where(sql<string>`r.trigger->'record'->>'id'`, '=', recordId)
        .orderBy('t.created_at')
        .limit(50)
        .execute(),
    );
    const components = await this.deps.components(ctx.tenantId);
    const out: TaskView[] = [];
    for (const r of rows) {
      const task = asTask(r);
      out.push(this.view(task, r, components, await this.mayAnswer(ctx, task)));
    }
    return out;
  }

  private view(
    task: TaskRow,
    run: { run_workflow: string; run_definition: unknown; run_trigger: unknown; run_actor: unknown },
    components: ReadonlyMap<string, ResolvedComponent>,
    canAnswer: boolean,
  ): TaskView {
    const definition = run.run_definition as { name?: string } | null;
    const trigger = run.run_trigger as RunTrigger | null;
    const decided = task as unknown as { decided_by?: Actor | null; decided_at?: Date | string | null };
    return {
      ...toTask(task),
      workflow: { id: run.run_workflow, name: definition?.name ?? run.run_workflow },
      ...(trigger ? aboutOf(trigger, components) : {}),
      askedBy: run.run_actor as Actor,
      ...(decided.decided_by ? { decidedBy: decided.decided_by } : {}),
      ...(decided.decided_at ? { decidedAt: new Date(decided.decided_at).toISOString() } : {}),
      canAnswer,
    };
  }

  /** The task as Approvals shows it, for listeners told after it changed. */
  private async viewById(tenantId: string, taskId: string): Promise<TaskView | undefined> {
    const r = await this.deps.db.tx(tenantId, (q) =>
      q
        .selectFrom('ew.workflow_tasks as t')
        .innerJoin('ew.workflow_runs as r', 'r.id', 't.run_id')
        .selectAll('t')
        .select(['r.workflow as run_workflow', 'r.definition as run_definition', 'r.trigger as run_trigger', 'r.actor as run_actor'])
        .where('t.id', '=', taskId)
        .executeTakeFirst(),
    );
    return r ? this.view(asTask(r), r, await this.deps.components(tenantId), false) : undefined;
  }

  /** Tell the listener about a task; whatever it does wrong stays out of the run. */
  private async tell(tenantId: string, taskId: string, what: 'assigned' | 'decided'): Promise<void> {
    const listener = this.deps.taskEvents;
    if (!listener) return;
    try {
      const view = await this.viewById(tenantId, taskId);
      if (view) await listener[what](tenantId, view);
    } catch {
      // Notifying is best effort: the task itself is saved either way.
    }
  }

  private async mayAnswer(ctx: CommandContext, t: Pick<TaskRow, 'roles' | 'users'>): Promise<boolean> {
    const person = personOf(ctx.actor);
    if (person !== undefined && t.users.includes(person)) return true;
    return t.roles.length > 0 && ctx.access.holdsAnyRole(t.roles);
  }

  /** Answer an approval (decision and comment) or a form (values). The run continues. */
  async answer(
    ctx: CommandContext,
    taskId: string,
    answer: { decision?: 'approved' | 'rejected'; comment?: string; values?: Record<string, unknown> },
  ): Promise<WorkflowTask> {
    const person = personOf(ctx.actor);
    if (person === undefined) throw new DomainError('FORBIDDEN', 'Only people and their agents answer tasks');
    const found = await this.deps.db.tx(ctx.tenantId, (q) =>
      q.selectFrom('ew.workflow_tasks').selectAll().where('id', '=', taskId).executeTakeFirst(),
    );
    const task = found ? asTask(found) : undefined;
    if (!task || !(await this.mayAnswer(ctx, task))) throw new DomainError('NOT_FOUND', 'No such task for you');
    if (task.status !== 'open') throw new DomainError('CONFLICT', `This task is ${task.status} already`);
    let result: Record<string, unknown>;
    if (task.kind === 'approval') {
      if (answer.decision === undefined) throw new DomainError('VALIDATION_FAILED', 'Approve or reject', { field: 'decision' });
      result = { decision: answer.decision, comment: answer.comment ?? '', decidedBy: person };
    } else {
      result = { ...formValues(task.fields ?? [], answer.values ?? {}), submittedBy: person };
    }
    const now = this.clock.now();
    const answered = await this.deps.db.tx(ctx.tenantId, async (q) => {
      const row = await q
        .updateTable('ew.workflow_tasks')
        .set({ status: 'done', result: jsonb(result), decided_by: jsonb(stripVia(ctx.actor)), decided_at: now })
        .where('id', '=', taskId)
        .where('status', '=', 'open')
        .returningAll()
        .executeTakeFirst();
      if (!row) throw new DomainError('CONFLICT', 'Someone answered this task just now');
      await q
        .updateTable('ew.workflow_runs')
        .set({ status: 'running', wake_at: null, wake_requested: true, updated_at: now })
        .where('id', '=', row.run_id)
        .where('status', 'in', ['running', 'waiting'])
        .execute();
      return toTask(asTask(row));
    });
    await this.tell(ctx.tenantId, answered.id, 'decided');
    return answered;
  }

  // ---------------------------------------------------------------- reading and stopping

  /** The newest runs, all of them or those one person caused. */
  async runs(
    tenantId: string,
    filter: { workflow?: string; status?: RunStatus; person?: string; limit?: number } = {},
  ): Promise<RunView[]> {
    const rows = await this.deps.db.tx(tenantId, (q) => {
      let query = q.selectFrom('ew.workflow_runs as r').selectAll('r');
      if (filter.workflow !== undefined) query = query.where('r.workflow', '=', filter.workflow);
      if (filter.status !== undefined) query = query.where('r.status', '=', filter.status);
      if (filter.person !== undefined) query = query.where(causedBy(filter.person), '=', true);
      return query
        .orderBy('r.started_at', 'desc')
        .limit(Math.min(filter.limit ?? 50, 500))
        .execute();
    });
    const components = await this.deps.components(tenantId);
    return rows.map((row) => {
      const r = toRun(asRun(row));
      return { ...r, ...aboutOf(r.trigger, components) };
    });
  }

  /** How each workflow of the workspace is doing: its last run whenever that was, and counts since `since`. */
  async activity(tenantId: string, since: Date): Promise<WorkflowActivity[]> {
    const components = await this.deps.components(tenantId);
    const ids = [...components.values()].filter((c) => c.type === 'workflow').map((c) => c.id);
    if (ids.length === 0) return [];
    // One index range per workflow, so a long history of runs is not read.
    const { rows } = await this.deps.db.tx(tenantId, (q) =>
      sql<{
        workflow: string;
        id: string | null;
        status: RunStatus | null;
        started_at: Date | null;
        message: string | null;
        runs: number;
        failed: number;
      }>`
        SELECT w.workflow, l.id, l.status, l.started_at, l.message, c.runs, c.failed
        FROM unnest(${ids}::text[]) AS w(workflow)
        LEFT JOIN LATERAL (
          SELECT r.id, r.status, r.started_at, r.error->>'message' AS message FROM ew.workflow_runs r
          WHERE r.workflow = w.workflow ORDER BY r.started_at DESC LIMIT 1
        ) l ON true
        CROSS JOIN LATERAL (
          SELECT count(*)::int AS runs, (count(*) FILTER (WHERE r.status = 'failed'))::int AS failed FROM ew.workflow_runs r
          WHERE r.workflow = w.workflow AND r.started_at >= ${since}
        ) c`.execute(q),
    );
    return rows.map((r) => ({
      workflow: r.workflow,
      runs: r.runs,
      failed: r.failed,
      ...(r.id !== null && r.status !== null && r.started_at !== null
        ? {
            last: {
              id: r.id,
              status: r.status,
              startedAt: new Date(r.started_at).toISOString(),
              ...(r.message !== null ? { message: r.message } : {}),
            },
          }
        : {}),
    }));
  }

  /** A run with its journal: which steps ran, what they gave, what it waits for. */
  async run(tenantId: string, runId: string): Promise<WorkflowRun & { steps: RunStep[]; tasks: WorkflowTask[] }> {
    return this.deps.db.tx(tenantId, async (q) => {
      const r = await q.selectFrom('ew.workflow_runs').selectAll().where('id', '=', runId).executeTakeFirst();
      if (!r) throw new DomainError('NOT_FOUND', `No run ${runId}`);
      const steps = await q
        .selectFrom('ew.workflow_journal')
        .select(['path', 'status', 'output', 'input', 'error', 'started_at', 'at'])
        .where('run_id', '=', runId)
        .orderBy('at')
        .orderBy('path')
        .execute();
      const tasks = (await q.selectFrom('ew.workflow_tasks').selectAll().where('run_id', '=', runId).orderBy('created_at').execute()).map(
        (t) => toTask(asTask(t)),
      );
      return {
        ...toRun(asRun(r)),
        // The trigger and steps as they were when it ran (ADR 0041).
        definition: r.definition as unknown as WorkflowProps,
        steps: steps.map((s) => ({
          path: s.path,
          status: s.status as JournalEntry['status'],
          output: s.output,
          ...(s.input !== null ? { input: s.input } : {}),
          ...(s.error !== null ? { error: s.error as RunStep['error'] } : {}),
          ...(s.started_at !== null ? { startedAt: new Date(s.started_at).toISOString() } : {}),
          at: new Date(s.at).toISOString(),
        })),
        tasks,
      };
    });
  }

  async cancel(tenantId: string, runId: string): Promise<void> {
    const now = this.clock.now();
    await this.deps.db.tx(tenantId, async (q) => {
      const r = await q
        .updateTable('ew.workflow_runs')
        .set({ status: 'cancelled', finished_at: now, updated_at: now, wake_at: null })
        .where('id', '=', runId)
        .where('status', 'in', ['running', 'waiting'])
        .executeTakeFirst();
      if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', 'Only running or waiting runs can be cancelled');
      await q
        .updateTable('ew.workflow_tasks')
        .set({ status: 'cancelled' })
        .where('run_id', '=', runId)
        .where('status', '=', 'open')
        .execute();
    });
  }

  // ---------------------------------------------------------------- journal (used by Execution)

  /**
   * @internal Write a journal entry. The input and when the step started are kept from the first
   * write unless given again (ADR 0041).
   */
  async record(
    run: RunRow,
    path: string,
    status: JournalEntry['status'],
    output: unknown,
    wakeAt?: Date,
    seen: { input?: unknown; error?: unknown } = {},
  ): Promise<void> {
    const at = this.clock.now();
    const input = seen.input === undefined ? null : jsonb(capped(seen.input));
    const error = seen.error === undefined ? null : jsonb(seen.error);
    const entry = { status, output: jsonb(output ?? null), wake_at: wakeAt ?? null, at };
    await this.deps.db.tx(run.tenant_id, (q) =>
      q
        .insertInto('ew.workflow_journal')
        .values({ run_id: run.id, tenant_id: run.tenant_id, path, ...entry, input, error, started_at: at })
        .onConflict((oc) =>
          oc.columns(['run_id', 'path']).doUpdateSet({
            ...entry,
            input: sql`coalesce(excluded.input, ew.workflow_journal.input)`,
            error: sql`excluded.error`,
          }),
        )
        .execute(),
    );
  }

  /** @internal */
  async taskAt(run: RunRow, path: string): Promise<TaskRow | undefined> {
    const r = await this.deps.db.tx(run.tenant_id, (q) =>
      q.selectFrom('ew.workflow_tasks').selectAll().where('run_id', '=', run.id).where('path', '=', path).executeTakeFirst(),
    );
    return r ? asTask(r) : undefined;
  }

  /** @internal */
  async createTask(
    run: RunRow,
    path: string,
    t: Omit<TaskRow, 'id' | 'run_id' | 'path' | 'status' | 'result' | 'created_at'>,
  ): Promise<void> {
    const id = stableUuid(run.id, path, 'task');
    const created = await this.deps.db.tx(run.tenant_id, (q) =>
      q
        .insertInto('ew.workflow_tasks')
        .values({
          id,
          tenant_id: run.tenant_id,
          run_id: run.id,
          path,
          kind: t.kind,
          title: t.title,
          description: t.description === undefined ? null : jsonb(t.description),
          roles: t.roles,
          users: t.users,
          fields: t.fields ? jsonb(t.fields) : null,
          status: 'open',
          created_at: this.clock.now(),
          due_at: t.due_at ?? null,
        })
        .onConflict((oc) => oc.columns(['run_id', 'path']).doNothing())
        .executeTakeFirst(),
    );
    // A replayed run finds the task already there: people were told the first time.
    if (created.numInsertedOrUpdatedRows === 1n) await this.tell(run.tenant_id, id, 'assigned');
  }

  /** @internal */
  async expireTask(run: RunRow, taskId: string): Promise<void> {
    await this.deps.db.tx(run.tenant_id, (q) =>
      q
        .updateTable('ew.workflow_tasks')
        .set({ status: 'expired', decided_at: this.clock.now() })
        .where('id', '=', taskId)
        .where('status', '=', 'open')
        .execute(),
    );
  }
}

/** The variables formulas can see, with their engine types. */
class Scope {
  constructor(
    readonly types: Readonly<Record<string, EngineType>>,
    readonly values: Readonly<Record<string, unknown>>,
  ) {}

  with(name: string, type: EngineType | undefined, value: unknown): Scope {
    if (type === undefined) return this;
    return new Scope({ ...this.types, [name]: type }, { ...this.values, [name]: value });
  }
}

/** The record a run is about, named by its title field (or its first text field). */
function aboutOf(trigger: RunTrigger, components: ReadonlyMap<string, ResolvedComponent>): Pick<TaskView, 'about'> {
  const record = trigger.record ?? trigger.before;
  if (trigger.object === undefined || !record || typeof record['id'] !== 'string') return {};
  const object = components.get(`object:${trigger.object}`);
  const titleField =
    (typeof object?.props['titleField'] === 'string' ? object.props['titleField'] : undefined) ??
    fieldsOf(components, trigger.object).find((f) => f.type === 'text')?.key;
  const title = titleField !== undefined ? record[titleField] : undefined;
  const singular = typeof object?.props['labelSingular'] === 'string' ? object.props['labelSingular'] : trigger.object;
  return {
    about: {
      object: trigger.object,
      id: record['id'],
      label: typeof title === 'string' || typeof title === 'number' ? String(title) : singular,
    },
  };
}

function fieldsOf(components: ReadonlyMap<string, ResolvedComponent>, object: string): FieldProps[] {
  return [...components.values()]
    .filter((c) => c.type === 'field' && c.props['object'] === object)
    .map((c) => c.props as unknown as FieldProps);
}

/** Record JSON as formulas see it: values plus id. */
function asVariable(r: unknown): Record<string, unknown> {
  const rec = r as { id: string; version?: number; values: Record<string, unknown> };
  // Numbers are exact decimal text in formulas.
  return { ...rec.values, id: rec.id, ...(rec.version !== undefined ? { version: String(rec.version) } : {}) };
}

/** One group as a workflow variable: group values by name, sums as exact decimals or money, count. */
function groupVariable(
  r: { keys: unknown[]; sums: Record<string, string | null>; currencies: Record<string, string | null>; count: number },
  shape: GroupsStepShape,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  shape.groupBy.forEach((g, i) => (out[g.as] = r.keys[i] ?? null));
  for (const s of shape.sums) {
    const amount = r.sums[s] ?? null;
    const currency = r.currencies[s] ?? null;
    out[s] = amount === null ? null : currency !== null ? { amount, currency } : amount;
  }
  out['count'] = String(r.count);
  return out;
}

function stripVia(a: Actor): Actor {
  if (a.type === 'user') return { type: 'user', id: a.id };
  if (a.type === 'agent') return { type: 'agent', id: a.id, onBehalfOf: a.onBehalfOf };
  return a;
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * Make a code or extension step's result match the outputs it declared, so formulas can rely on
 * them: numbers become exact decimal text, missing outputs become null, anything else is an error.
 */
function conform(
  raw: unknown,
  outputs: Readonly<Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE>>,
  path: string,
): Record<string, unknown> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    throw new DomainError('VALIDATION_FAILED', `${path} must return an object with ${Object.keys(outputs).join(', ')}`);
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const bad: string[] = [];
  const num = (v: unknown): string | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' && DECIMAL.test(v) ? v : undefined;
  for (const [k, t] of Object.entries(outputs)) {
    const v = r[k];
    if (v === undefined || v === null) {
      out[k] = null;
      continue;
    }
    let ok: unknown;
    if (t === 'text' && typeof v === 'string') ok = v;
    else if (t === 'bool' && typeof v === 'boolean') ok = v;
    else if (t === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ok = v;
    else if (t === 'number') ok = num(v);
    else if (t === 'money' && typeof v === 'object') {
      const m = v as { amount?: unknown; currency?: unknown };
      const amount = num(m.amount);
      if (amount !== undefined && typeof m.currency === 'string' && /^[A-Z]{3}$/.test(m.currency)) ok = { amount, currency: m.currency };
    }
    if (ok === undefined) bad.push(`${k} is not a ${t}`);
    else out[k] = ok;
  }
  if (bad.length > 0) throw new DomainError('VALIDATION_FAILED', `${path} returned ${bad.join(', ')}`);
  return out;
}

function formValues(fields: NonNullable<TaskRow['fields']>, given: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const f of fields) {
    const v = given[f.key];
    if (v === undefined || v === null || v === '') {
      if (f.required) errors.push(`${f.label} is required`);
      out[f.key] = null;
      continue;
    }
    const ok =
      (f.type === 'text' && typeof v === 'string' && v.length <= 10_000) ||
      (f.type === 'number' && typeof v === 'string' && DECIMAL.test(v)) ||
      (f.type === 'bool' && typeof v === 'boolean') ||
      (f.type === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ||
      (f.type === 'money' &&
        typeof v === 'object' &&
        typeof (v as { amount?: unknown }).amount === 'string' &&
        DECIMAL.test((v as { amount: string }).amount) &&
        /^[A-Z]{3}$/.test(String((v as { currency?: unknown }).currency)));
    if (!ok) errors.push(`${f.label} is not a valid ${f.type}`);
    out[f.key] = v;
  }
  const unknown = Object.keys(given).filter((k) => !fields.some((f) => f.key === k));
  if (unknown.length > 0) errors.push(`Unknown fields: ${unknown.join(', ')}`);
  if (errors.length > 0) throw new DomainError('VALIDATION_FAILED', errors.join('; '));
  return out;
}

/** One replay of one run. */
class Execution {
  current: string | undefined;
  /** What each step was given this time, recorded with how it ended (ADR 0041). */
  readonly inputs = new Map<string, unknown>();

  constructor(
    private readonly w: WorkflowEngine,
    private readonly run: RunRow,
    private readonly journal: Map<string, JournalEntry>,
    private readonly components: ReadonlyMap<string, ResolvedComponent>,
  ) {}

  private ctx(): CommandContext {
    const a = this.run.actor;
    const via = { workflow: this.run.workflow, run: this.run.id, depth: this.run.depth };
    const actor: Actor = a.type === 'user' ? { ...a, via } : a.type === 'agent' ? { ...a, via } : a;
    return { tenantId: this.run.tenant_id, actor, access: this.w.internals.access(this.run.tenant_id, actor) };
  }

  private exec(command: string, input: unknown): Promise<unknown> {
    return this.w.internals.execute(this.ctx(), command, input);
  }

  private async done(path: string, output: unknown): Promise<void> {
    const input = this.inputs.get(path);
    await this.w.record(this.run, path, 'done', output, undefined, input !== undefined ? { input } : {});
    this.journal.set(path, { status: 'done', output, wake_at: null });
  }

  /** Note what a step is given, before it acts; the value is what its formulas worked out to. */
  private given<T>(path: string, input: T): T {
    this.inputs.set(path, input);
    return input;
  }

  /** The step that was running when the run failed: its input and the error (ADR 0041). */
  async failed(error: { code: string; message: string; details?: unknown }): Promise<void> {
    if (this.current === undefined) return;
    const input = this.inputs.get(this.current);
    await this.w.record(this.run, this.current, 'failed', null, undefined, { ...(input !== undefined ? { input } : {}), error });
  }

  private resolve(v: WorkflowValue | undefined, scope: Scope): Promise<unknown> {
    return resolveValue(v, (f) => this.w.evaluate(f, scope));
  }

  private recordType(object: string): EngineType {
    return recordEngineType(fieldsOf(this.components, object));
  }

  async steps(steps: readonly WorkflowStep[], prefix: string, scope: Scope): Promise<Scope> {
    let s = scope;
    for (const step of steps) s = await this.step(step, `${prefix}${step.id}`, s);
    return scope; // outputs inside a block are not visible after it
  }

  private async step(step: WorkflowStep, path: string, scope: Scope): Promise<Scope> {
    this.current = path;
    const st = step as WorkflowStep & Record<string, unknown>;
    const entry = this.journal.get(path);
    const object = st['object'] as string | undefined;
    if (entry?.status === 'done' && step.type !== 'branch' && step.type !== 'iterator')
      return scope.with(step.id, this.outputType(st), entry.output);
    switch (step.type) {
      case 'recordCreate': {
        const values = (await this.resolve(st['values'] as WorkflowValue, scope)) as Record<string, unknown>;
        this.given(path, { object, values });
        const id = stableUuid(this.run.id, path);
        let rec: unknown;
        try {
          rec = await this.exec('records.create', { object, values, id });
        } catch (e) {
          // Created before a restart: the id is ours.
          if (!(isDomainError(e) && e.code === 'CONFLICT' && e.details['reason'] === 'id')) throw e;
          rec = await this.exec('records.get', { object, id });
        }
        const out = asVariable(rec);
        await this.done(path, out);
        return scope.with(step.id, this.recordType(object ?? ''), out);
      }
      case 'recordUpdate':
      case 'recordTransition': {
        const id = await this.w.evaluate((st['record'] as { $formula: string }).$formula, scope);
        if (typeof id !== 'string') throw new DomainError('VALIDATION_FAILED', `${path}: the record formula gave no id`);
        const current = (await this.exec('records.get', { object, id })) as { version: number };
        // Started before a restart and the record moved on since: the step already happened.
        if (entry?.status === 'started' && current.version !== (entry.output as { version: number }).version) {
          const out = asVariable(current);
          await this.done(path, out);
          return scope.with(step.id, this.recordType(object ?? ''), out);
        }
        const values = step.type === 'recordUpdate' ? await this.resolve(st['values'] as WorkflowValue, scope) : undefined;
        const input = this.given(
          path,
          step.type === 'recordUpdate' ? { object, record: id, values } : { object, record: id, event: st['event'] },
        );
        await this.w.record(this.run, path, 'started', { version: current.version }, undefined, { input });
        const rec =
          step.type === 'recordUpdate'
            ? await this.exec('records.update', { object, id, version: current.version, values })
            : await this.exec('records.transition', { object, id, version: current.version, event: st['event'] });
        const out = asVariable(rec);
        await this.done(path, out);
        return scope.with(step.id, this.recordType(object ?? ''), out);
      }
      case 'recordFind': {
        const filter = await Promise.all(
          ((st['filter'] as { field: string; op: string; value?: WorkflowValue }[] | undefined) ?? []).map(async (f) => ({
            field: f.field,
            op: f.op,
            value: await this.resolve(f.value, scope),
          })),
        );
        const listInput = this.given(path, { object, filter, limit: (st['limit'] as number | undefined) ?? MAX_ITEMS });
        const page = (await this.exec('records.list', listInput)) as {
          records: unknown[];
        };
        const out = page.records.map(asVariable);
        await this.done(path, out);
        return scope.with(step.id, { list: this.recordType(object ?? '') }, out);
      }
      case 'recordGroups': {
        const shape = st as unknown as GroupsStepShape & {
          limit?: number;
          filter?: { field: string; op: string; value?: WorkflowValue }[];
        };
        const typed = groupsOutputType((o) => fieldsOf(this.components, o), shape);
        if (typed.type === undefined) throw new DomainError('VALIDATION_FAILED', `${path}: ${typed.problems.join('; ')}`);
        const filter = await Promise.all(
          (shape.filter ?? []).map(async (f) => ({ field: f.field, op: f.op, value: await this.resolve(f.value, scope) })),
        );
        const limit = shape.limit ?? MAX_ITEMS;
        this.given(path, { object, groupBy: shape.groupBy.map((g) => g.field), sums: [...shape.sums], filter, limit });
        // One more than the limit is asked for, so a list that does not fit fails instead of being cut.
        const page = (await this.exec('records.groups', {
          object,
          groupBy: shape.groupBy.map((g) => g.field),
          sums: [...shape.sums],
          filter,
          limit: limit + 1,
        })) as {
          rows: { keys: unknown[]; sums: Record<string, string | null>; currencies: Record<string, string | null>; count: number }[];
        };
        if (page.rows.length > limit)
          throw new DomainError('VALIDATION_FAILED', `${path}: more than ${limit} groups; narrow the filters or raise the limit`);
        const out = page.rows.map((r) => groupVariable(r, shape));
        await this.done(path, out);
        return scope.with(step.id, typed.type, out);
      }
      case 'command': {
        const commandInput = await this.resolve(st['input'] as WorkflowValue, scope);
        this.given(path, { command: st['command'], input: commandInput });
        const out = await this.exec(st['command'] as string, commandInput);
        await this.done(path, out ?? null);
        return scope;
      }
      case 'branch': {
        let choice: number;
        const chosen = this.journal.get(`${path}#choice`);
        if (chosen) choice = chosen.output as number;
        else {
          const branches = st['branches'] as { when: string }[];
          choice = -1;
          for (const [i, b] of branches.entries()) {
            if ((await this.w.evaluate(b.when, scope)) === true) {
              choice = i;
              break;
            }
          }
          await this.w.record(this.run, `${path}#choice`, 'done', choice);
        }
        this.given(path, { conditions: (st['branches'] as { when: string; label?: string }[]).map((b) => b.label ?? b.when) });
        const steps =
          choice >= 0 ? (st['branches'] as { steps: WorkflowStep[] }[])[choice]?.steps : (st['otherwise'] as WorkflowStep[] | undefined);
        await this.steps(steps ?? [], `${path}/${choice}/`, scope);
        if (entry?.status !== 'done') await this.done(path, { branch: choice });
        return scope;
      }
      case 'iterator': {
        let items: unknown[];
        const saved = this.journal.get(`${path}#items`);
        if (saved) items = saved.output as unknown[];
        else {
          const v = await this.w.evaluate((st['over'] as { $formula: string }).$formula, scope);
          if (!Array.isArray(v)) throw new DomainError('VALIDATION_FAILED', `${path}: "over" did not give a list`);
          if (v.length > MAX_ITEMS) throw new DomainError('VALIDATION_FAILED', `${path}: at most ${MAX_ITEMS} items per iterator`);
          items = v;
          await this.w.record(this.run, `${path}#items`, 'done', items);
        }
        this.given(path, { items });
        const overType = this.w.typeOf((st['over'] as { $formula: string }).$formula, scope);
        const itemType = overType !== undefined && typeof overType === 'object' && 'list' in overType ? overType.list : undefined;
        for (const [i, item] of items.entries())
          await this.steps(st['steps'] as WorkflowStep[], `${path}[${i}]/`, scope.with('item', itemType, item));
        if (entry?.status !== 'done') await this.done(path, { items: items.length });
        return scope;
      }
      case 'fail': {
        const message = this.given(path, await this.resolve(st['message'] as WorkflowValue, scope));
        throw new DomainError('VALIDATION_FAILED', typeof message === 'string' && message.trim() !== '' ? message : 'The workflow stopped');
      }
      case 'delay': {
        const now = this.w.now();
        let wake = entry?.wake_at ? new Date(entry.wake_at) : undefined;
        if (!wake) {
          if (st['for'] !== undefined) wake = addDuration(now, st['for'] as string);
          else {
            const d = await this.w.evaluate((st['until'] as { $formula: string }).$formula, scope);
            if (typeof d !== 'string') throw new DomainError('VALIDATION_FAILED', `${path}: "until" gave no date`);
            wake = new Date(`${d}T00:00:00Z`);
          }
          await this.w.record(this.run, path, 'waiting', null, wake, { input: this.given(path, { until: wake.toISOString() }) });
        }
        if (wake > now) throw new Wait(wake);
        await this.done(path, { waitedUntil: wake.toISOString() });
        return scope;
      }
      case 'approval':
      case 'form': {
        const task = await this.w.taskAt(this.run, path);
        if (!task) {
          const users = await Promise.all(
            ((st['assignees'] as { users?: { $formula: string }[] }).users ?? []).map((u) => this.w.evaluate(u.$formula, scope)),
          );
          const due = st['timeout'] !== undefined ? addDuration(this.w.now(), st['timeout'] as string) : null;
          const task = {
            kind: step.type,
            title: st['title'] as string,
            description: st['description'] !== undefined ? await this.resolve(st['description'] as WorkflowValue, scope) : undefined,
            roles: (st['assignees'] as { roles?: string[] }).roles ?? [],
            users: users.filter((u): u is string => typeof u === 'string' && /^[0-9a-f-]{36}$/.test(u)),
            fields: (st['fields'] as TaskRow['fields'] | undefined) ?? null,
            due_at: due,
          };
          await this.w.createTask(this.run, path, task);
          const input = this.given(path, {
            title: task.title,
            ...(task.description !== undefined ? { description: task.description } : {}),
            roles: task.roles,
            users: task.users,
            ...(due ? { due: due.toISOString() } : {}),
          });
          await this.w.record(this.run, path, 'waiting', null, due ?? undefined, { input });
          throw new Wait(due ?? undefined);
        }
        let out: Record<string, unknown>;
        if (task.status === 'done' && task.result) out = task.result;
        else if (task.status === 'open' && task.due_at && new Date(task.due_at) <= this.w.now()) {
          await this.w.expireTask(this.run, task.id);
          if (st['onTimeout'] === 'fail') throw new DomainError('CONFLICT', `${st['title'] as string}: nobody answered in time`);
          out =
            step.type === 'approval'
              ? { decision: 'expired', comment: '', decidedBy: '' }
              : {
                  ...Object.fromEntries(((st['fields'] as { key: string }[] | undefined) ?? []).map((f) => [f.key, null])),
                  submittedBy: '',
                };
        } else if (task.status === 'open') throw new Wait(task.due_at ? new Date(task.due_at) : undefined);
        else throw new DomainError('CONFLICT', `${st['title'] as string} was ${task.status}`);
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'code':
      case 'extension': {
        const input = this.given(path, await this.resolve(st['input'] as WorkflowValue | undefined, scope));
        let raw: unknown;
        if (step.type === 'code') {
          const runner = this.w.internals.code;
          if (!runner) throw new DomainError('NOT_CONFIGURED', 'Code steps are not set up on this server');
          raw = await runner.run(st['source'] as string, input, { timeoutMs: (st['timeoutMs'] as number | undefined) ?? 1000 });
        } else {
          const ext = this.w.internals.extension;
          if (!ext) throw new DomainError('NOT_CONFIGURED', 'Extension steps are not set up on this server');
          raw = await ext(this.ctx(), st['extension'] as string, input);
        }
        const outputs = st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined;
        const out = outputs ? conform(raw, outputs, path) : raw;
        await this.done(path, out ?? null);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'httpRequest': {
        const http = this.w.internals.http;
        if (!http) throw new DomainError('NOT_CONFIGURED', 'Web API steps are not set up on this server');
        const text = (v: unknown, what: string): string => {
          if (typeof v === 'string') return v;
          if (typeof v === 'number' || typeof v === 'boolean') return String(v);
          throw new DomainError('VALIDATION_FAILED', `${path}: ${what} must be text`);
        };
        const strings = async (rec: unknown, what: string): Promise<Record<string, string> | undefined> => {
          if (rec === undefined) return undefined;
          const r = (await this.resolve(rec as WorkflowValue, scope)) as Record<string, unknown>;
          return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, text(v, `${what}.${k}`)]));
        };
        const query = await strings(st['query'], 'query');
        const headers = await strings(st['headers'], 'headers');
        const request = {
          method: st['method'] as 'GET',
          path: text(await this.resolve(st['path'] as WorkflowValue, scope), 'path'),
          ...(query ? { query } : {}),
          ...(headers ? { headers } : {}),
          ...(st['body'] !== undefined ? { body: await this.resolve(st['body'] as WorkflowValue, scope) } : {}),
        };
        this.given(path, { connection: st['connection'], ...request });
        const res = await http(this.run.tenant_id, st['connection'] as string, {
          ...request,
          // A retried step sends the same key, so APIs that honour it do not act twice.
          idempotencyKey: stableUuid(this.run.id, path),
        });
        if (!res.ok && st['failOnError'] !== false)
          throw new DomainError('UPSTREAM_FAILED', `${st['connection'] as string} answered ${res.status}`, {
            status: res.status,
            body: typeof res.body === 'string' ? res.body.slice(0, 500) : res.body,
          });
        const outputs = st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined;
        const fields =
          outputs && res.ok ? conform(res.body, outputs, path) : Object.fromEntries(Object.keys(outputs ?? {}).map((k) => [k, null]));
        const out = { status: String(res.status), ok: res.ok, ...fields, ...(outputs ? {} : { body: res.body }) };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'connectorAction': {
        const run = this.w.internals.connector;
        if (!run) throw new DomainError('NOT_CONFIGURED', 'Connector steps are not set up on this server');
        const input: Record<string, unknown> = {};
        for (const [k, v] of Object.entries((st['input'] as Record<string, WorkflowValue> | undefined) ?? {})) {
          const value = await this.resolve(v, scope);
          if (value !== null && value !== undefined) input[k] = value;
        }
        const connection = st['connection'] as string;
        // A retried step sends the same key, so services that honour it do not act twice.
        const pin = {
          ...(typeof st['connector'] === 'string' ? { connector: st['connector'] } : {}),
          ...(typeof st['version'] === 'string' ? { version: st['version'] } : {}),
        };
        this.given(path, { connection, action: st['action'], ...(pin.version !== undefined ? { version: pin.version } : {}), input });
        const res = await run(this.run.tenant_id, connection, st['action'] as string, input, stableUuid(this.run.id, path), pin);
        if (!res.ok && st['failOnError'] !== false)
          throw new DomainError(
            'UPSTREAM_FAILED',
            `${connection} answered ${String(res.status)}${res.error !== undefined ? `: ${res.error}` : ''}`,
            {
              status: res.status,
            },
          );
        const outputs = st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined;
        let fields: Record<string, unknown> = Object.fromEntries(Object.keys(outputs ?? {}).map((k) => [k, null]));
        if (outputs && res.ok && res.data !== null && typeof res.data === 'object' && !Array.isArray(res.data)) {
          // Services often send ids as numbers; a text output takes them as text.
          const data = Object.fromEntries(
            Object.entries(res.data as Record<string, unknown>).map(([k, v]) => [
              k,
              outputs[k] === 'text' && (typeof v === 'number' || typeof v === 'boolean') ? String(v) : v,
            ]),
          );
          fields = conform(data, outputs, path);
        }
        const out = { status: String(res.status), ok: res.ok, ...fields, ...(outputs ? {} : { data: res.data }) };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'aiAgent': {
        const write = this.w.internals.write;
        if (!write) throw new DomainError('NOT_CONFIGURED', 'AI steps are not set up on this server');
        const instructions = await this.resolve(st['instructions'] as WorkflowValue, scope);
        const input = st['input'] !== undefined ? await this.resolve(st['input'] as WorkflowValue, scope) : null;
        this.given(path, { instructions, input });
        const text = await write(this.run.tenant_id, this.ctx().actor, {
          instructions: typeof instructions === 'string' ? instructions : JSON.stringify(instructions),
          input,
          maxWords: (st['maxWords'] as number | undefined) ?? 200,
        });
        const out = { text };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'sendEmail': {
        const email = this.w.internals.email;
        if (!email) throw new DomainError('NOT_CONFIGURED', 'Email steps are not set up on this server');
        const list = async (v: unknown): Promise<string[]> => {
          const r = await this.resolve(v as WorkflowValue, scope);
          const all = (Array.isArray(r) ? r : [r]).filter((x) => x !== null && x !== '');
          if (!all.every((x): x is string => typeof x === 'string'))
            throw new DomainError('VALIDATION_FAILED', `${path}: recipients must be email addresses`);
          return all;
        };
        const textOf = async (v: unknown): Promise<string> => {
          const r = await this.resolve(v as WorkflowValue, scope);
          return typeof r === 'string' ? r : r === null ? '' : JSON.stringify(r);
        };
        const cc = st['cc'] !== undefined ? await list(st['cc']) : [];
        const message = {
          to: await list(st['to']),
          ...(cc.length > 0 ? { cc } : {}),
          subject: await textOf(st['subject']),
          text: await textOf(st['text']),
          ...(st['html'] !== undefined ? { html: await textOf(st['html']) } : {}),
        };
        const attachments = await this.documents(st['attachments'] as EmailAttachment[] | undefined, scope, path);
        const names = attachments.map((a) => a.name);
        this.given(path, { connection: st['connection'], ...message, ...(names.length > 0 ? { attachments: names } : {}) });
        const sent = await email(this.run.tenant_id, st['connection'] as string, {
          ...message,
          messageId: stableUuid(this.run.id, path),
          ...(attachments.length > 0 ? { attachments } : {}),
        });
        const out = { messageId: sent.messageId };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'publishEvent': {
        const ref = st['event'] as string;
        const parsed = parseModuleEventRef(ref);
        const contract = (this.w.internals.moduleEvents ?? []).find((c) => c.type === parsed?.type && c.version === parsed.version);
        const owner = this.components.get(this.run.workflow)?.definedBy;
        // The pipeline checks this too; a module's events are published only by its own workflows.
        if (!contract || owner !== `module:${contract.module}`)
          throw new DomainError('FORBIDDEN', `${path}: this workflow may not publish ${ref}`);
        const given = (await this.resolve(st['payload'] as WorkflowValue, scope)) as Record<string, unknown>;
        const payload = Object.fromEntries(Object.keys(contract.payload).map((k) => [k, given[k] ?? null]));
        this.given(path, { event: ref, payload });
        const id = stableUuid(this.run.id, path);
        const actor = this.ctx().actor;
        // Same transaction rules as record events: the outbox row is the event; replays write it once.
        await this.w.internals.db.tx(this.run.tenant_id, (q) =>
          q
            .insertInto('ew.outbox')
            .values({
              id,
              tenant_id: this.run.tenant_id,
              type: contract.type,
              version: contract.version,
              occurred_at: this.w.now(),
              actor: jsonb(actor),
              payload: jsonb(payload),
            })
            .onConflict((oc) => oc.column('id').doNothing())
            .execute(),
        );
        const out = { eventId: id };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      default:
        throw new DomainError('VALIDATION_FAILED', `"${step.type}" steps are not available yet`);
    }
  }

  /** The documents an email carries, made now. One that cannot be made stops the email. */
  private async documents(
    wanted: EmailAttachment[] | undefined,
    scope: Scope,
    path: string,
  ): Promise<{ name: string; bytes: Uint8Array }[]> {
    const out: { name: string; bytes: Uint8Array }[] = [];
    for (const a of wanted ?? []) {
      const make = this.w.internals.document;
      if (!make) throw new DomainError('NOT_CONFIGURED', 'Documents are not set up on this server');
      const record = await this.resolve(a.record, scope);
      if (typeof record !== 'string') throw new DomainError('VALIDATION_FAILED', `${path}: choose the record to make a document of`);
      out.push(await make(this.run.tenant_id, this.ctx().actor, a.document, record));
    }
    return out;
  }

  private outputType(st: WorkflowStep & Record<string, unknown>): EngineType | undefined {
    const object = st['object'] as string | undefined;
    switch (st.type) {
      case 'recordCreate':
      case 'recordUpdate':
      case 'recordTransition':
        return this.recordType(object ?? '');
      case 'recordFind':
        return { list: this.recordType(object ?? '') };
      case 'recordGroups':
        return groupsOutputType((o) => fieldsOf(this.components, o), st as unknown as GroupsStepShape).type;
      case 'approval':
        return APPROVAL_OUTPUT_TYPE;
      case 'form': {
        const record: Record<string, EngineType> = { submittedBy: 'text' };
        for (const f of st['fields'] as { key: string; type: keyof typeof FORM_FIELD_ENGINE_TYPE }[])
          record[f.key] = FORM_FIELD_ENGINE_TYPE[f.type];
        return { record };
      }
      case 'httpRequest': {
        const outputs = (st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined) ?? {};
        return {
          record: {
            status: 'number',
            ok: 'bool',
            ...Object.fromEntries(Object.entries(outputs).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])),
          },
        };
      }
      case 'connectorAction': {
        const outputs = (st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined) ?? {};
        return {
          record: {
            status: 'number',
            ok: 'bool',
            ...Object.fromEntries(Object.entries(outputs).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])),
          },
        };
      }
      case 'aiAgent':
        return { record: { text: 'text' } };
      case 'sendEmail':
        return { record: { messageId: 'text' } };
      case 'publishEvent':
        return { record: { eventId: 'text' } };
      case 'code':
      case 'extension': {
        const outputs = st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined;
        if (!outputs) return undefined;
        return { record: Object.fromEntries(Object.entries(outputs).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])) };
      }
      default:
        return undefined;
    }
  }
}
