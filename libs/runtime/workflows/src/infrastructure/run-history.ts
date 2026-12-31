import type { WorkflowProps } from '@ew/shared/contracts';
import { DomainError, type Clock } from '@ew/shared/utils';
import { sql } from 'kysely';
import type { RunStatus, WorkflowRun, RunView, WorkflowActivity, RunStep, WorkflowTask } from '../domain/run';
import type { WorkflowEngineDeps } from './engine-deps';
import { aboutOf, type JournalEntry, asRun, asTask, toRun, toTask, causedBy } from './rows';

/** Reading runs, and stopping one. */
export class RunHistory {
  constructor(
    private readonly deps: Pick<WorkflowEngineDeps, 'db' | 'components'>,
    private readonly clock: Clock,
  ) {}

  /** The newest runs, all of them or those one person caused. */
  async list(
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
      const name = components.get(r.workflow)?.props['name'];
      return { ...r, ...(typeof name === 'string' ? { name } : {}), ...aboutOf(r.trigger, components) };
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
  async one(tenantId: string, runId: string): Promise<WorkflowRun & { steps: RunStep[]; tasks: WorkflowTask[] }> {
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
}
