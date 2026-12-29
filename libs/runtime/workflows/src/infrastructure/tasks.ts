import { formValues } from '../domain/answers';
import { stableUuid } from '../domain/values';
import type { CommandContext } from '@ew/platform/commands';
import type { ResolvedComponent } from '@ew/platform/layering';
import { jsonb } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { DomainError, type Clock } from '@ew/shared/utils';
import { sql } from 'kysely';
import type { RunTrigger, WorkflowTask, TaskView, TaskFilter } from '../domain/run';
import type { WorkflowEngineDeps } from './engine-deps';
import { type RunRow, type TaskRow, asTask, toTask, personOf, causedBy, stripVia, aboutOf } from './rows';

/** Approvals and forms: who they wait on, and their answers. */
export class WorkflowTasks {
  constructor(
    private readonly deps: Pick<WorkflowEngineDeps, 'db' | 'components' | 'taskEvents'>,
    private readonly clock: Clock,
  ) {}

  /**
   * Tasks for Approvals. open: every open task the actor may answer (the badge). waiting: open
   * approvals they may answer. forms: open forms they may answer. asked: open tasks on runs they
   * started. decided: tasks they answered or that were answered on their runs, newest first.
   */
  async list(ctx: CommandContext, filter: TaskFilter = 'open'): Promise<TaskView[]> {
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
  async forRecord(ctx: CommandContext, object: string, recordId: string): Promise<TaskView[]> {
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

  /** The task a step made, if it did. */
  async at(run: RunRow, path: string): Promise<TaskRow | undefined> {
    const r = await this.deps.db.tx(run.tenant_id, (q) =>
      q.selectFrom('ew.workflow_tasks').selectAll().where('run_id', '=', run.id).where('path', '=', path).executeTakeFirst(),
    );
    return r ? asTask(r) : undefined;
  }

  /** Ask someone; people are told once. */
  async create(run: RunRow, path: string, t: Omit<TaskRow, 'id' | 'run_id' | 'path' | 'status' | 'result' | 'created_at'>): Promise<void> {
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

  /** Nobody answered in time. */
  /** Ask again what nobody answered in time, with as long to answer as before. People are told again. */
  async reopen(run: RunRow, path: string): Promise<void> {
    const task = await this.at(run, path);
    if (!task || (task.status !== 'expired' && task.status !== 'cancelled')) return;
    const now = this.clock.now();
    const asked = await this.deps.db.tx(run.tenant_id, (q) =>
      q
        .updateTable('ew.workflow_tasks')
        .set((eb) => ({
          status: 'open',
          created_at: now,
          decided_at: null,
          due_at: sql<Date | null>`${now}::timestamptz + (${eb.ref('due_at')} - ${eb.ref('created_at')})`,
        }))
        .where('id', '=', task.id)
        .execute(),
    );
    if (asked.length > 0) await this.tell(run.tenant_id, task.id, 'assigned');
  }

  async expire(run: RunRow, taskId: string): Promise<void> {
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
