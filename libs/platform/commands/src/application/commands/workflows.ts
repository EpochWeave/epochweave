import { z } from 'zod';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { values } from './schemas';

/** What the workflow commands need from the workflow runtime (implemented by @ew/runtime/workflows). */
export interface WorkflowsPort {
  startManually(ctx: CommandContext, workflow: string, recordId?: string): Promise<string>;
  tasks(ctx: CommandContext): Promise<unknown[]>;
  answer(
    ctx: CommandContext,
    taskId: string,
    answer: { decision?: 'approved' | 'rejected'; comment?: string; values?: Record<string, unknown> },
  ): Promise<unknown>;
  runs(
    tenantId: string,
    filter: { workflow?: string; status?: 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled'; limit?: number },
  ): Promise<{ actor: CommandContext['actor'] }[]>;
  run(tenantId: string, runId: string): Promise<{ actor: CommandContext['actor'] }>;
  cancel(tenantId: string, runId: string): Promise<void>;
  webhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }>;
  rotateWebhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }>;
}

/**
 * Workflows: start one by hand, see runs, answer approvals and forms, cancel. People see the runs
 * they caused; those who manage metadata see all.
 */
export function workflowCommands(deps: { workflows: WorkflowsPort }): AnyCommand[] {
  const person = (a: CommandContext['actor']): string | undefined =>
    a.type === 'user' ? a.id : a.type === 'agent' ? a.onBehalfOf : undefined;
  const mine = (ctx: CommandContext, r: { actor: CommandContext['actor'] }): boolean =>
    person(r.actor) !== undefined && person(r.actor) === person(ctx.actor);
  const seeAll = (ctx: CommandContext): Promise<boolean> => ctx.access.can('manageMetadata');
  return [
    defineCommand({
      name: 'workflows.start',
      title: 'Run a workflow',
      description: 'Start a workflow that is run by hand, on a record when it needs one. It acts as you.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Record > Run workflow', ai: true },
      input: z.object({ workflow: z.string().regex(/^workflow:[a-zA-Z0-9._-]{3,160}$/), recordId: z.uuid().optional() }),
      handler: async (ctx, i) => ({ runId: await deps.workflows.startManually(ctx, i.workflow, i.recordId) }),
    }),
    defineCommand({
      name: 'workflows.runs',
      title: 'Workflow runs',
      description: 'Recent runs: yours, or everyone’s if you manage metadata.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Automations > Runs', ai: true },
      input: z.object({
        workflow: z.string().max(200).optional(),
        status: z.enum(['running', 'waiting', 'completed', 'failed', 'cancelled']).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      handler: async (ctx, i) => {
        const runs = await deps.workflows.runs(ctx.tenantId, i);
        return (await seeAll(ctx)) ? runs : runs.filter((r) => mine(ctx, r));
      },
    }),
    defineCommand({
      name: 'workflows.run',
      title: 'Workflow run',
      description: 'One run: each step it took, what it gave, and what it waits for.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Automations > Runs > Run', ai: true },
      input: z.object({ runId: z.uuid() }),
      handler: async (ctx, i) => {
        const r = await deps.workflows.run(ctx.tenantId, i.runId);
        if (!mine(ctx, r) && !(await seeAll(ctx))) throw new DomainError('NOT_FOUND', `No run ${i.runId}`);
        return r;
      },
    }),
    defineCommand({
      name: 'workflows.cancel',
      title: 'Cancel a run',
      description: 'Stop a running or waiting run; its open tasks are cancelled.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Automations > Runs > Cancel', ai: true },
      input: z.object({ runId: z.uuid() }),
      handler: async (ctx, i) => {
        const r = await deps.workflows.run(ctx.tenantId, i.runId);
        if (!mine(ctx, r) && !(await seeAll(ctx))) throw new DomainError('NOT_FOUND', `No run ${i.runId}`);
        await deps.workflows.cancel(ctx.tenantId, i.runId);
        return { cancelled: true };
      },
    }),
    defineCommand({
      name: 'workflows.webhookSecret',
      title: 'Webhook secret',
      description: 'The signing secret and path of a webhook workflow, to set up the sender.',
      requires: 'manageMetadata',
      readOnly: true,
      surfaces: { ui: 'Automations > Workflow > Webhook', ai: true },
      input: z.object({ workflow: z.string().regex(/^workflow:[a-zA-Z0-9._-]{3,160}$/) }),
      handler: (ctx, i) => deps.workflows.webhookSecret(ctx.tenantId, i.workflow),
    }),
    defineCommand({
      name: 'workflows.rotateWebhookSecret',
      title: 'New webhook secret',
      description: 'Replace a webhook’s signing secret; requests signed with the old one stop working.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Automations > Workflow > Webhook > Rotate', ai: true },
      input: z.object({ workflow: z.string().regex(/^workflow:[a-zA-Z0-9._-]{3,160}$/) }),
      handler: (ctx, i) => deps.workflows.rotateWebhookSecret(ctx.tenantId, i.workflow),
    }),
    defineCommand({
      name: 'workflows.tasks',
      title: 'My tasks',
      description: 'Approvals and forms waiting for you.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Inbox > Tasks', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.workflows.tasks(ctx),
    }),
    defineCommand({
      name: 'workflows.answer',
      title: 'Answer a task',
      description: 'Approve or reject an approval (with a comment), or submit a form’s values. The workflow continues.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Inbox > Tasks > Answer', ai: true },
      input: z.object({
        taskId: z.uuid(),
        decision: z.enum(['approved', 'rejected']).optional(),
        comment: z.string().max(4000).optional(),
        values: z.record(z.string(), z.unknown()).optional(),
      }),
      handler: (ctx, i) => {
        const { taskId, ...answer } = i;
        return deps.workflows.answer(ctx, taskId, answer);
      },
    }),
  ];
}
