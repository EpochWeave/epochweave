import type { workflowCommands } from '@ew/platform/commands';
import type { HttpCall } from '@ew/platform/connections';
import type { WorkflowEngine } from '@ew/runtime/workflows';

/** The engine's methods the workflow commands use (bound, so they keep `this`). */
export function workflowsPort(
  w: WorkflowEngine,
): Omit<Parameters<typeof workflowCommands>[0]['workflows'], 'webhookSecret' | 'rotateWebhookSecret'> {
  return {
    startManually: (ctx, workflow, recordId) => w.startManually(ctx, workflow, recordId),
    tasks: (ctx) => w.tasks(ctx),
    answer: (ctx, taskId, answer) => w.answer(ctx, taskId, answer),
    runs: (tenantId, filter) => w.runs(tenantId, filter),
    run: (tenantId, runId) => w.run(tenantId, runId),
    cancel: (tenantId, runId) => w.cancel(tenantId, runId),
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
