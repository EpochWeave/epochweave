import type { CommandContext } from '@ew/platform/commands';
import type { EventHandler } from '@ew/platform/events';
import { jsonb, type Query, type TableRow } from '@ew/platform/tenancy';
import {
  FORM_FIELD_ENGINE_TYPE,
  recordEngineType,
  workflowPropsSchema,
  type Actor,
  type WorkflowProps,
  eventEngineType,
} from '@ew/shared/contracts';
import { DomainError, isDomainError, stableStringify, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { sql } from 'kysely';
import { continues } from '../domain/continues';
import type { RunTrigger, WorkflowRun } from '../domain/run';
import { Scope, fieldsOf } from '../domain/variables';
import { linksAs } from './links';
import { startScope } from './start-scope';
import { rehearse, type Rehearsal } from './rehearsal';
import type { WorkflowEngineDeps } from './engine-deps';
import { Execution, Wait } from './execution';
import { Formulas } from './formulas';
import { Journal } from './journal';
import { type RunRow, asRun, stripVia, personOf } from './rows';
import { RunHistory } from './run-history';
import { WorkflowTasks } from './tasks';

/** Workflows that start workflows stop at this depth. */
export const MAX_DEPTH = 5;
const TOO_DEEP = `Workflows started each other ${String(MAX_DEPTH)} levels deep; stopped to prevent a loop`;
/** Retries for infrastructure failures (database, network) before a run fails. */
const MAX_ATTEMPTS = 10;
const LEASE_MS = 120_000;
/** How many workspaces at once, and how many runs of each at a time. */
const LIMITS = { lanes: 8, runs: 20 };
/** The advisory lock under which runs are taken. */
const CLAIM_LOCK = 0x65770064;

/**
 * Durable workflows on Postgres. A run replays its steps from the start each time it is woken:
 * steps already in the journal return their recorded output instead of running again, so a run
 * survives restarts and deploys. Side effects are safe to replay: creates use an id derived from
 * the run and step, updates and transitions are skipped when the record moved on since the step
 * started. Plain command steps run at least once.
 */
export class WorkflowEngine {
  /** Approvals and forms that runs wait for. */
  readonly tasks: WorkflowTasks;
  /** Runs and how they went. */
  readonly history: RunHistory;
  private readonly clock: Clock;
  private readonly formulas: Formulas;
  private readonly journal: Journal;
  /** The workspaces whose runs this process is at, each with its work. */
  private readonly lanes = new Map<string, Promise<void>>();

  constructor(private readonly deps: WorkflowEngineDeps) {
    this.clock = deps.clock ?? systemClock;
    this.formulas = new Formulas(deps.engine, this.clock);
    this.journal = new Journal(deps.db, this.clock);
    this.tasks = new WorkflowTasks(deps, this.clock);
    this.history = new RunHistory(deps, this.clock);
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
          error: tooDeep ? jsonb({ code: 'LIMIT', message: TOO_DEEP }) : null,
          started_at: now,
          updated_at: now,
          finished_at: tooDeep ? now : null,
        })
        .execute();
    if (q) await insert(q);
    else await this.deps.db.tx(tenantId, insert);
    if (tooDeep) await this.tellFailed({ id, tenant_id: tenantId, ...input }, TOO_DEEP);
    return id;
  }

  /** Start a workflow with a manual trigger, as the caller, optionally on one record. */
  async startManually(ctx: CommandContext, workflowId: string, recordIds: readonly string[] = []): Promise<string[]> {
    const components = await this.deps.components(ctx.tenantId);
    const comp = components.get(workflowId);
    const def = comp?.type === 'workflow' ? workflowPropsSchema.safeParse(comp.props) : undefined;
    if (!def?.success) throw new DomainError('NOT_FOUND', `No workflow ${workflowId}`);
    if (def.data.trigger.type !== 'manual')
      throw new DomainError('VALIDATION_FAILED', `${def.data.name} starts on its own; it cannot be started by hand`);
    if (def.data.enabled === false) throw new DomainError('CONFLICT', `${def.data.name} is switched off`);
    const object = def.data.trigger.object;
    const records: Record<string, unknown>[] = [];
    if (object !== undefined) {
      if (recordIds.length === 0)
        throw new DomainError('VALIDATION_FAILED', `${def.data.name} runs on a ${object} record; say which`, { field: 'recordId' });
      // Every one is read before anything starts, so a record that is gone starts nothing.
      for (const id of new Set(recordIds)) {
        const r = (await this.deps.execute(ctx, 'records.get', { object, id })) as { id: string; values: Record<string, unknown> };
        records.push({ ...r.values, id: r.id });
      }
    }
    const about = object !== undefined ? { object } : {};
    const triggers: RunTrigger[] =
      def.data.trigger.many === true
        ? [{ type: 'manual', ...about, record: null, records }]
        : records.length > 0
          ? records.map((record) => ({ type: 'manual', ...about, record }))
          : [{ type: 'manual', ...about, record: null }];
    const runs: string[] = [];
    for (const trigger of triggers)
      runs.push(
        await this.start(ctx.tenantId, {
          workflow: workflowId,
          definition: def.data,
          trigger,
          actor: stripVia(ctx.actor),
          depth: (ctx.actor.type === 'user' || ctx.actor.type === 'agent' ? (ctx.actor.via?.depth ?? 0) : 0) + 1,
        }),
      );
    return runs;
  }

  /** Go through a workflow as it is written, saving and sending nothing, to see what each step would do. */
  async rehearse(ctx: CommandContext, props: WorkflowProps, recordIds: readonly string[] = []): Promise<Rehearsal> {
    return rehearse(this.deps, ctx, props, recordIds, this.clock);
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
          if (t.type !== 'recordEvent' || t.object !== p.object) continue;
          if (t.event !== event && !(t.event === 'saved' && (event === 'created' || event === 'updated'))) continue;
          const changed = (key: string): boolean => JSON.stringify(p.before?.[key] ?? null) !== JSON.stringify(p.after?.[key] ?? null);
          if (event === 'updated' && t.fields !== undefined && !t.fields.some(changed)) continue;
          if (t.transitionEvent !== undefined && p.transition?.event !== t.transitionEvent) continue;
          if (t.toState !== undefined && p.transition?.to !== t.toState) continue;
          const record = p.after ? { ...p.after, id: p.id } : null;
          const before = p.before ? { ...p.before, id: p.id } : null;
          if (t.condition !== undefined) {
            const fields = fieldsOf(components, p.object);
            const scope = new Scope(
              {
                today: 'date',
                startedBy: 'text',
                record: recordEngineType(fields),
                ...(event === 'updated' ? { before: recordEngineType(fields) } : {}),
              },
              { today: this.formulas.today(), startedBy: personOf(actor) ?? null, record: record ?? before, before },
              { record: p.object, before: p.object },
              linksAs(this.deps, { tenantId: e.tenantId, actor, access: this.deps.access(e.tenantId, actor) }, components),
            );
            if ((await this.formulas.evaluate(t.condition, scope)) !== true) continue;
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
      { today: this.formulas.today(), payload },
    );
    return (await this.formulas.evaluate(condition, scope)) === true;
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
                { today: this.formulas.today(), event: e.payload },
              );
              if ((await this.formulas.evaluate(t.condition, scope)) !== true) continue;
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
   * Take the runs that are due (new, woken by a task, or past their wake time) and start on them. Each workspace is
   * a lane: its runs go one after another in their order, in one process at a time, and lanes go side by side, so a
   * slow run holds up its own workspace only. `done` settles when the lanes that were started are through.
   */
  async take(limits: { readonly lanes: number; readonly runs: number } = LIMITS): Promise<{ taken: number; done: Promise<void> }> {
    const free = limits.lanes - this.lanes.size;
    const claimed = free > 0 ? await this.claim(free, limits.runs) : [];
    const started = [...new Set(claimed.map((r) => r.tenant_id))].map((tenantId) => {
      const lane = this.lane(claimed.filter((r) => r.tenant_id === tenantId)).finally(() => this.lanes.delete(tenantId));
      this.lanes.set(tenantId, lane);
      return lane;
    });
    return { taken: claimed.length, done: allOf(started) };
  }

  /** Take the runs that are due and see them through. */
  async tick(): Promise<{ ran: number }> {
    const { taken, done } = await this.take();
    await done;
    return { ran: taken };
  }

  /** Until every lane that was started is through, before the process stops. */
  async settled(): Promise<void> {
    await Promise.allSettled(this.lanes.values());
  }

  private claim(lanes: number, runs: number): Promise<RunRow[]> {
    const now = this.clock.now();
    const due = sql`(status = 'running' AND (wake_at IS NULL OR wake_at <= ${now}) OR status = 'waiting' AND wake_at <= ${now})
      AND (lease_until IS NULL OR lease_until < ${now})`;
    return this.deps.db.systemTx(async (q) => {
      // Two processes that take at the same moment would not see each other's lanes.
      await sql`SELECT pg_advisory_xact_lock(${CLAIM_LOCK})`.execute(q);
      const { rows } = await sql<TableRow<'ew.workflow_runs'>>`
        WITH lanes AS (
          SELECT tenant_id FROM ew.workflow_runs WHERE ${due}
             -- A suspended workspace's runs wait until it is restored (ADR 0031).
             AND tenant_id NOT IN (SELECT id FROM ew.tenants WHERE suspended_at IS NOT NULL)
             AND tenant_id NOT IN (SELECT tenant_id FROM ew.workflow_runs WHERE status IN ('running', 'waiting') AND lease_until >= ${now})
           GROUP BY tenant_id ORDER BY min(updated_at) LIMIT ${lanes})
        UPDATE ew.workflow_runs SET lease_until = ${this.leaseEnd()}, wake_requested = false
         WHERE id IN (
           SELECT r.id FROM lanes CROSS JOIN LATERAL (
             SELECT id FROM ew.workflow_runs WHERE tenant_id = lanes.tenant_id AND ${due}
              ORDER BY updated_at, id LIMIT ${runs} FOR UPDATE SKIP LOCKED) r)
        RETURNING *`.execute(q);
      return rows.map(asRun).sort((a, b) => a.updated_at.getTime() - b.updated_at.getTime() || (a.id < b.id ? -1 : 1));
    });
  }

  /** One workspace's runs, in order. A run that breaks the engine itself does not keep the next from its turn. */
  private async lane(runs: readonly RunRow[]): Promise<void> {
    let broke: { readonly error: unknown } | undefined;
    for (const [i, run] of runs.entries()) {
      const waiting = runs.slice(i).map((r) => r.id);
      try {
        // Cancelled while it waited for its turn, or taken by another process after this one stood still.
        if (!(await this.renew(waiting)).has(run.id)) continue;
        const beat = setInterval(() => {
          this.renew(waiting).catch(() => undefined);
        }, LEASE_MS / 4);
        try {
          await this.execute(run);
        } finally {
          clearInterval(beat);
        }
      } catch (error) {
        broke ??= { error };
      }
    }
    if (broke) throw broke.error;
  }

  /** Keep holding runs that are still held; gives the ones that are. */
  private async renew(ids: readonly string[]): Promise<Set<string>> {
    const held = await this.deps.db.systemDb
      .updateTable('ew.workflow_runs')
      .set({ lease_until: this.leaseEnd() })
      .where('id', 'in', ids)
      .where('status', 'in', ['running', 'waiting'])
      .where('lease_until', '>=', this.clock.now())
      .returning('id')
      .execute();
    return new Set(held.map((r) => r.id));
  }

  private leaseEnd(): Date {
    return new Date(this.clock.now().getTime() + LEASE_MS);
  }

  private async execute(run: RunRow): Promise<void> {
    const journal = await this.journal.of(run);
    const components = await this.deps.components(run.tenant_id);
    const exec = new Execution(
      { deps: this.deps, clock: this.clock, formulas: this.formulas, journal: this.journal, tasks: this.tasks },
      run,
      journal,
      components,
    );
    const scope = startScope(run, components, this.formulas.today(), exec.links());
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
    if (status === 'failed' && error) await this.tellFailed(run, error.message);
  }

  /**
   * Go on with a failed run from the step that failed: finished steps are not done again, and the step is tried with
   * the same keys, so a service that heard it the first time can tell. When the workflow was changed since and still
   * has the finished steps, the run goes on as the workflow is now, so that what was put right counts.
   */
  async tryAgain(tenantId: string, runId: string, by: Actor): Promise<{ latest: boolean }> {
    const run = await this.deps.db.tx(tenantId, async (q) => {
      const r = await q.selectFrom('ew.workflow_runs').selectAll().where('id', '=', runId).executeTakeFirst();
      if (!r) throw new DomainError('NOT_FOUND', `No run ${runId}`);
      return asRun(r);
    });
    if (run.status !== 'failed') throw new DomainError('CONFLICT', 'Only a run that failed can be tried again');
    if (run.depth > MAX_DEPTH) throw new DomainError('CONFLICT', TOO_DEEP);
    const journal = await this.journal.of(run);
    const now = this.clock.now();
    const current = workflowPropsSchema.safeParse((await this.deps.components(tenantId)).get(run.workflow)?.props);
    const latest =
      current.success &&
      stableStringify(current.data) !== stableStringify(run.definition) &&
      continues(run.definition, current.data, journal);
    // Before the run is let go: a worker may pick it up at once.
    if (run.error?.step !== undefined) await this.tasks.reopen(run, run.error.step);
    await this.journal.record(run, '#again', 'done', { by, latest });
    await this.deps.db.tx(tenantId, async (q) => {
      const again = await q
        .updateTable('ew.workflow_runs')
        .set({
          status: 'running',
          error: null,
          attempts: 0,
          finished_at: null,
          wake_at: null,
          lease_until: null,
          updated_at: now,
          ...(latest ? { definition: jsonb(current.data) } : {}),
        })
        .where('id', '=', runId)
        .where('status', '=', 'failed')
        .executeTakeFirst();
      if (again.numUpdatedRows === 0n) throw new DomainError('CONFLICT', 'Someone is trying this run again already');
    });
    return { latest };
  }

  /** Telling is best effort: the run is saved as failed either way. */
  private async tellFailed(run: Pick<RunRow, 'id' | 'tenant_id' | 'workflow' | 'definition'>, error: string): Promise<void> {
    try {
      await this.deps.runFailed?.(run.tenant_id, { id: run.id, workflow: run.workflow, name: run.definition.name, error });
    } catch {
      // Nothing to undo.
    }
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
}

/** Every one is waited for; the first failure is thrown after that. */
async function allOf(work: readonly Promise<void>[]): Promise<void> {
  const failed = (await Promise.allSettled(work)).find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}
