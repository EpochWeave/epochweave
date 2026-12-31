import { z } from 'zod';
import type { ObjectModel } from '@ew/platform/data';
import type { Actor, WorkflowProps } from '@ew/shared/contracts';
import { DomainError, type Clock } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { values } from './schemas';
import { parseWorkflow } from './workflow-builder';

type Values = Readonly<Record<string, unknown>>;
/** What a run holds of the records it was started by and worked on. */
interface RunData {
  readonly actor: Actor;
  readonly trigger: {
    readonly object?: string;
    readonly record?: Values | null;
    readonly before?: Values | null;
    readonly records?: readonly Values[];
    readonly payload?: Values;
  };
  readonly about?: { readonly object: string; readonly label: string };
  readonly steps?: readonly {
    readonly path: string;
    readonly output: unknown;
    readonly input?: unknown;
    readonly error?: { readonly code: string; readonly message: string };
  }[];
}

/** What the workflow commands need from the workflow runtime (implemented by @ew/runtime/workflows). */
export interface WorkflowsPort {
  startManually(ctx: CommandContext, workflow: string, recordIds?: readonly string[]): Promise<string[]>;
  /** Go through a workflow that is still being written; nothing is saved or sent. */
  rehearse(ctx: CommandContext, workflow: WorkflowProps, recordIds?: readonly string[]): Promise<unknown>;
  tasks(ctx: CommandContext, filter: 'open' | 'waiting' | 'forms' | 'asked' | 'decided'): Promise<unknown[]>;
  tasksFor(ctx: CommandContext, object: string, recordId: string): Promise<unknown[]>;
  answer(
    ctx: CommandContext,
    taskId: string,
    answer: { decision?: 'approved' | 'rejected'; comment?: string; values?: Record<string, unknown> },
  ): Promise<unknown>;
  runs(
    tenantId: string,
    /** `person`: only the runs that person caused. */
    filter: { workflow?: string; status?: 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled'; person?: string; limit?: number },
  ): Promise<RunData[]>;
  /** Each workflow's last run, and how many ran and failed since a moment. */
  activity(tenantId: string, since: Date): Promise<unknown[]>;
  run(tenantId: string, runId: string): Promise<RunData>;
  cancel(tenantId: string, runId: string): Promise<void>;
  /** Go on with a failed run; whether it uses the workflow as it is now. */
  tryAgain(tenantId: string, runId: string, by: Actor): Promise<{ latest: boolean }>;
  webhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }>;
  rotateWebhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }>;
  /** The secret address a connector trigger's service sends to (ADR 0038). */
  connectorHook?(tenantId: string, workflow: string): Promise<{ path: string }>;
}

const ACTIVITY_DAYS = 30;

/**
 * Workflows: start one by hand, see runs, answer approvals and forms, cancel. People see the runs
 * they caused; those who manage metadata see all.
 */
export function workflowCommands(deps: {
  workflows: WorkflowsPort;
  clock: Clock;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
}): AnyCommand[] {
  const person = (a: CommandContext['actor']): string | undefined =>
    a.type === 'user' ? a.id : a.type === 'agent' ? a.onBehalfOf : undefined;
  const mine = (ctx: CommandContext, r: { actor: CommandContext['actor'] }): boolean =>
    person(r.actor) !== undefined && person(r.actor) === person(ctx.actor);
  const seeAll = (ctx: CommandContext): Promise<boolean> => ctx.access.can('manageMetadata');
  /**
   * Runs as someone may read them whose role hides fields. The steps of a workflow see every field, so
   * what they read and gave is left out, and the record that started the run has only what its reader sees.
   */
  const withoutHidden = async <T extends RunData>(ctx: CommandContext, runs: readonly T[]): Promise<T[]> => {
    const models = await deps.models(ctx.tenantId);
    const hidden = new Map(await Promise.all([...models.keys()].map(async (k) => [k, await ctx.access.hiddenFields(k)] as const)));
    if (![...hidden.values()].some((fields) => fields.size > 0)) return [...runs];
    return runs.map((r) => {
      const { payload: _payload, ...trigger } = r.trigger;
      const kept = hidden.get(trigger.object ?? '');
      const seen = (v: Values): Values => Object.fromEntries(Object.entries(v).filter(([k]) => kept?.has(k) !== true));
      const named = r.about ? models.get(r.about.object)?.object : undefined;
      return {
        ...r,
        ...(r.about && named && hidden.get(r.about.object)?.has(named.titleField ?? '') === true
          ? { about: { ...r.about, label: named.labelSingular } }
          : {}),
        trigger: {
          ...trigger,
          ...(trigger.record ? { record: seen(trigger.record) } : {}),
          ...(trigger.before ? { before: seen(trigger.before) } : {}),
          ...(trigger.records ? { records: trigger.records.map(seen) } : {}),
        },
        ...(r.steps
          ? {
              steps: r.steps.map(({ input: _input, output, error, ...step }) => ({
                ...step,
                ...(error ? { error: { code: error.code, message: error.message } } : {}),
                // Which path was taken is no field of a record, and the run is drawn by it.
                output: step.path.endsWith('#choice') ? output : null,
              })),
            }
          : {}),
        withheld: true,
      };
    });
  };
  return [
    defineCommand({
      name: 'workflows.start',
      title: 'Run a workflow',
      description:
        'Start a workflow that is run by hand, on a record when it needs one, or on many with recordIds: once for each, or once for all when the workflow is made for many. It acts as you.',
      requires: 'member',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Record > Run workflow; Object list > chosen records > Run workflow', ai: true },
      input: z.object({
        workflow: z.string().regex(/^workflow:[a-zA-Z0-9._-]{3,160}$/),
        recordId: z.uuid().optional(),
        recordIds: z.array(z.uuid()).min(1).max(100).optional(),
      }),
      handler: async (ctx, i) => {
        const runs = await deps.workflows.startManually(ctx, i.workflow, i.recordIds ?? (i.recordId !== undefined ? [i.recordId] : []));
        return { runId: runs[0], runs: runs.length };
      },
    }),
    defineCommand({
      name: 'workflows.try',
      title: 'Try a workflow',
      description:
        'Go through a workflow as it is written, published or not, and see what each step would do. Records are read, but nothing is saved, sent or asked: approvals are taken as given, forms as filled in and waits as over. Give the records to try it on; without them it takes the latest.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Automations > Workflow editor > Try it', ai: true },
      input: z.object({ props: z.record(z.string(), z.unknown()), recordIds: z.array(z.uuid()).min(1).max(100).optional() }),
      handler: (ctx, i) => deps.workflows.rehearse(ctx, parseWorkflow(i.props), i.recordIds),
    }),
    defineCommand({
      name: 'workflows.runs',
      title: 'Workflow runs',
      description: 'Recent runs: yours, or everyone’s if you manage metadata.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Workflows > Runs', ai: true },
      input: z.object({
        workflow: z.string().max(200).optional(),
        status: z.enum(['running', 'waiting', 'completed', 'failed', 'cancelled']).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      handler: async (ctx, i) => {
        if (await seeAll(ctx)) return deps.workflows.runs(ctx.tenantId, i);
        const me = person(ctx.actor);
        return me === undefined ? [] : withoutHidden(ctx, await deps.workflows.runs(ctx.tenantId, { ...i, person: me }));
      },
    }),
    defineCommand({
      name: 'workflows.activity',
      title: 'How workflows are doing',
      description: 'Each workflow’s last run and how it ended, with how many ran and failed in the last 30 days.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Workflows', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.workflows.activity(ctx.tenantId, new Date(deps.clock.now().getTime() - ACTIVITY_DAYS * 86_400_000)),
    }),
    defineCommand({
      name: 'workflows.run',
      title: 'Workflow run',
      description: 'One run: each step it took, what it gave, and what it waits for.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Automations > Runs > Run', ai: true },
      input: z.object({ runId: z.uuid() }),
      handler: async (ctx, i) => {
        const r = await deps.workflows.run(ctx.tenantId, i.runId);
        if (await seeAll(ctx)) return r;
        if (!mine(ctx, r)) throw new DomainError('NOT_FOUND', `No run ${i.runId}`);
        return (await withoutHidden(ctx, [r]))[0];
      },
    }),
    defineCommand({
      name: 'workflows.cancel',
      title: 'Cancel a run',
      description: 'Stop a running or waiting run; its open tasks are cancelled.',
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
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
      name: 'workflows.retry',
      title: 'Try a failed run again',
      description:
        'Go on with a run that failed, from the step that failed. Steps that were done are not done again. If the workflow was changed since, the run goes on as it is now when that still fits what was done.',
      requires: 'member',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Automations > Runs > Try again', ai: true },
      input: z.object({ runId: z.uuid() }),
      handler: async (ctx, i) => {
        const r = await deps.workflows.run(ctx.tenantId, i.runId);
        if (!mine(ctx, r) && !(await seeAll(ctx))) throw new DomainError('NOT_FOUND', `No run ${i.runId}`);
        return deps.workflows.tryAgain(ctx.tenantId, i.runId, ctx.actor);
      },
    }),
    defineCommand({
      name: 'workflows.webhookSecret',
      title: 'Webhook secret',
      description: 'The signing secret and path of a webhook workflow, to set up the sender.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      forPeople: true,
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
      ai: false,
      destructive: true,
      forPeople: true,
      surfaces: { ui: 'Automations > Workflow > Webhook > Rotate', ai: true },
      input: z.object({ workflow: z.string().regex(/^workflow:[a-zA-Z0-9._-]{3,160}$/) }),
      handler: (ctx, i) => deps.workflows.rotateWebhookSecret(ctx.tenantId, i.workflow),
    }),
    defineCommand({
      name: 'workflows.connectorHook',
      title: 'Connector trigger address',
      description: 'The secret address a service sends a connector trigger’s items to; give it to the service.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Automations > Workflow > Trigger', ai: true },
      input: z.object({ workflow: z.string().regex(/^workflow:[a-zA-Z0-9._-]{3,160}$/) }),
      handler: (ctx, i) => {
        if (!deps.workflows.connectorHook) throw new DomainError('NOT_CONFIGURED', 'Connector triggers are not set up on this server');
        return deps.workflows.connectorHook(ctx.tenantId, i.workflow);
      },
    }),
    defineCommand({
      name: 'workflows.tasks',
      title: 'Approvals',
      description:
        'Approvals and forms from workflows, with the record each is about, the workflow and who asked. open (default): everything you can answer now; waiting: approvals you can decide; forms: forms you can fill in; asked: open ones on runs you started; decided: ones you answered or that were answered on your runs, newest first.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Approvals', ai: true },
      input: z.object({ filter: z.enum(['open', 'waiting', 'forms', 'asked', 'decided']).default('open') }),
      handler: (ctx, i) => deps.workflows.tasks(ctx, i.filter),
    }),
    defineCommand({
      name: 'workflows.tasksFor',
      title: 'Approvals on a record',
      description:
        'Open approvals and forms on one record you can read, for its record page: canAnswer says which wait on you; the others show what the record waits on.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Record page > Waiting for your approval', ai: true },
      input: z.object({ object: z.string().min(1).max(120), id: z.uuid() }),
      handler: (ctx, i) => deps.workflows.tasksFor(ctx, i.object, i.id),
    }),
    defineCommand({
      name: 'workflows.answer',
      title: 'Answer a task',
      description: 'Approve or reject an approval (with a comment), or submit a form’s values. The workflow continues.',
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
      surfaces: { ui: 'Approvals > Approve, Reject or Submit', ai: true },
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
