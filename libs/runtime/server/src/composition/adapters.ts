import type { CommandContext, workflowCommands } from '@ew/platform/commands';
import type { HttpCall } from '@ew/platform/connections';
import type { TaskView, WorkflowEngine } from '@ew/runtime/workflows';
import type { Actor } from '@ew/shared/contracts';

/** The engine's methods the workflow commands use (bound, so they keep `this`). */
export function workflowsPort(
  w: WorkflowEngine,
  /** Members' names by user id, to say who asked and who decided. */
  names: (tenantId: string) => Promise<ReadonlyMap<string, string>>,
  /** Throws unless the person may read the record; approvals on a record show only to its readers. */
  mayRead: (ctx: CommandContext, object: string, id: string) => Promise<void>,
): Omit<Parameters<typeof workflowCommands>[0]['workflows'], 'webhookSecret' | 'rotateWebhookSecret'> {
  const whoIn = (people: ReadonlyMap<string, string>) => (a: Actor | undefined) => {
    const id = a?.type === 'user' ? a.id : a?.type === 'agent' ? a.onBehalfOf : undefined;
    return id !== undefined ? { id, name: people.get(id) ?? 'A former member' } : null;
  };
  const named = async (tenantId: string, tasks: readonly TaskView[]) => {
    const who = whoIn(await names(tenantId));
    return tasks.map((t) => ({ ...t, askedBy: who(t.askedBy), decidedBy: who(t.decidedBy) }));
  };
  return {
    startManually: (ctx, workflow, recordIds) => w.startManually(ctx, workflow, recordIds),
    rehearse: (ctx, workflow, recordIds) => w.rehearse(ctx, workflow, recordIds),
    tasks: async (ctx, filter) => named(ctx.tenantId, await w.tasks.list(ctx, filter)),
    tasksFor: async (ctx, object, id) => {
      await mayRead(ctx, object, id);
      return named(ctx.tenantId, await w.tasks.forRecord(ctx, object, id));
    },
    answer: (ctx, taskId, answer) => w.tasks.answer(ctx, taskId, answer),
    runs: async (tenantId, filter) => {
      const runs = await w.history.list(tenantId, filter);
      const who = whoIn(await names(tenantId));
      return runs.map((r) => ({ ...r, startedBy: who(r.actor) }));
    },
    activity: (tenantId, since) => w.history.activity(tenantId, since),
    run: (tenantId, runId) => w.history.one(tenantId, runId),
    cancel: (tenantId, runId) => w.history.cancel(tenantId, runId),
    tryAgain: (tenantId, runId, by) => w.tryAgain(tenantId, runId, by),
  };
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/** A web API call from a plugin, checked into the shape the connection client takes. */
export function httpCall(r: { method: string; path: string; query?: unknown; headers?: unknown; body?: unknown }): HttpCall {
  const method = METHODS.find((m) => m === r.method.toUpperCase());
  if (!method) throw new Error(`method must be one of ${METHODS.join(', ')}`);
  const strings = (v: unknown, what: string): Record<string, string> | undefined => {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'object' || Array.isArray(v) || !Object.values(v).every((x) => typeof x === 'string'))
      throw new Error(`${what} must map names to text`);
    return v as Record<string, string>;
  };
  const query = strings(r.query, 'query');
  const headers = strings(r.headers, 'headers');
  return {
    method,
    path: r.path,
    ...(query ? { query } : {}),
    ...(headers ? { headers } : {}),
    ...(r.body !== undefined ? { body: r.body } : {}),
  };
}
