import { z } from 'zod';
import { workflowPropsSchema, type ChangeOp } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import type { MetadataPipeline } from './ports';

/** A workflow as written, or a validation error saying where it is wrong. */
export function parseWorkflow(raw: unknown): ReturnType<typeof workflowPropsSchema.parse> {
  const w = workflowPropsSchema.safeParse(raw);
  if (!w.success)
    throw new DomainError(
      'VALIDATION_FAILED',
      w.error.issues
        .slice(0, 5)
        .map((x) => `${x.path.join('.')}: ${x.message}`)
        .join('; '),
    );
  return w.data;
}

const keySchema = z.string().regex(/^[a-z][a-zA-Z0-9]{1,59}$/, 'A camelCase key such as weeklySalesSummary');

/**
 * Building workflows from one request (ADR 0038): the shape of a workflow, and saving one through
 * the change pipeline. The assistant proposes `workflows.save`; it runs when the person confirms.
 */
/**
 * Steps and triggers that use a connection but name no version get the connector's newest one, so
 * the saved workflow says which connector and version each uses (ADR 0040).
 */
async function pinConnectors(
  w: Record<string, unknown>,
  pin: (connection: string) => Promise<{ connector: string; version: string }>,
): Promise<void> {
  const visit = async (v: unknown): Promise<void> => {
    if (Array.isArray(v)) {
      for (const x of v) await visit(x);
      return;
    }
    if (v === null || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (
      (o['type'] === 'connectorAction' || o['type'] === 'connector') &&
      typeof o['connection'] === 'string' &&
      o['version'] === undefined
    ) {
      const p = await pin(o['connection']);
      if (o['connector'] === undefined) o['connector'] = p.connector;
      if (o['connector'] === p.connector) o['version'] = p.version;
    }
    for (const x of Object.values(o)) await visit(x);
  };
  await visit(w);
}

/** Drafts of workflows saved as people edit (autosave). */
export interface WorkflowDraftsPort {
  list(tenantId: string): Promise<readonly { workflow: string; props: Record<string, unknown>; savedAt: string }[]>;
  get(tenantId: string, workflow: string): Promise<unknown>;
  save(tenantId: string, workflow: string, props: Record<string, unknown>, actor: CommandContext['actor']): Promise<{ savedAt: string }>;
  discard(tenantId: string, workflow: string): Promise<void>;
}

const workflowId = z
  .string()
  .regex(/^workflow:[a-z][a-zA-Z0-9]*\.[a-zA-Z][a-zA-Z0-9]{0,79}$/, 'A workflow id such as workflow:custom.welcome');

export function workflowBuilderCommands(deps: {
  pipeline: MetadataPipeline;
  /** Server-side drafts for the workflow editor. */
  drafts?: WorkflowDraftsPort;
  /** The connector and newest version behind a connection. */
  pin?: (tenantId: string, connection: string) => Promise<{ connector: string; version: string }>;
}): AnyCommand[] {
  const drafts = (): WorkflowDraftsPort => {
    if (!deps.drafts) throw new DomainError('NOT_CONFIGURED', 'Workflow drafts are not set up on this server');
    return deps.drafts;
  };
  return [
    defineCommand({
      name: 'workflows.drafts',
      title: 'Workflow drafts',
      description: 'Workflows with unpublished changes: which, by whom and when last saved.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Settings > Builder > Workflows', ai: false },
      input: z.object({}),
      handler: async (ctx) =>
        (await drafts().list(ctx.tenantId)).map((d) => ({
          workflow: d.workflow,
          name: typeof d.props['name'] === 'string' ? d.props['name'] : d.workflow,
          savedAt: d.savedAt,
        })),
    }),
    defineCommand({
      name: 'workflows.draft',
      title: 'A workflow draft',
      description: 'The saved draft of a workflow, or null when it has no unpublished changes.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Automations > Workflow editor', ai: false },
      input: z.object({ workflow: workflowId }),
      handler: (ctx, i) => drafts().get(ctx.tenantId, i.workflow),
    }),
    defineCommand({
      name: 'workflows.saveDraft',
      title: 'Save a workflow draft',
      description: 'Save unpublished changes to a workflow. The editor does this on its own as people edit; publishing is separate.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      surfaces: { ui: 'Automations > Workflow editor > Save', ai: false },
      input: z.object({ workflow: workflowId, props: z.record(z.string(), z.unknown()) }),
      handler: (ctx, i) => drafts().save(ctx.tenantId, i.workflow, i.props, ctx.actor),
    }),
    defineCommand({
      name: 'workflows.discardDraft',
      title: 'Discard a workflow draft',
      description: 'Throw away unpublished changes; the published workflow stays as it is.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Automations > Workflow editor > Discard changes', ai: false },
      input: z.object({ workflow: workflowId }),
      handler: async (ctx, i) => {
        await drafts().discard(ctx.tenantId, i.workflow);
        return { discarded: true };
      },
    }),
    defineCommand({
      name: 'workflows.schema',
      title: 'How workflows are written',
      description:
        'The JSON schema of a workflow: its trigger (record event, manual, schedule, webhook, module event, connector) and steps (records, approvals, forms, email, web API, connector actions, AI text, branches and more). Read it before proposing workflows.save.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Automations > Workflow editor', ai: true },
      input: z.object({}),
      handler: () => Promise.resolve(z.toJSONSchema(workflowPropsSchema, { unrepresentable: 'any', io: 'input' })),
    }),
    defineCommand({
      name: 'workflows.save',
      title: 'Save a workflow',
      description:
        'Create or replace a workflow of this workspace (key "weeklySalesSummary" becomes workflow:custom.weeklySalesSummary). It is checked like any change and saved as the next metadata version; formulas reference earlier steps by id.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Automations > Workflow editor > Save', ai: true },
      input: z.object({ key: keySchema, workflow: z.record(z.string(), z.unknown()) }),
      preview: (_ctx, i) => Promise.resolve({ title: `Save the workflow "${parseWorkflow(i.workflow).name}"` }),
      handler: async (ctx, i) => {
        const w = parseWorkflow(i.workflow);
        const pin = deps.pin;
        if (pin) await pinConnectors(w, (connection) => pin(ctx.tenantId, connection));
        const resolved = await deps.pipeline.resolved(ctx.tenantId);
        const id = `workflow:custom.${i.key}`;
        const existing = resolved.components.find((c) => c.id === id);
        const op: ChangeOp =
          existing && existing.definedBy !== 'tenant'
            ? { op: 'upsertEntry', entry: { op: 'patch', id, props: w as unknown as Record<string, unknown> } }
            : { op: 'upsertEntry', entry: { op: 'define', id, type: 'workflow', props: w as unknown as Record<string, unknown> } };
        const applied = await deps.pipeline.apply(
          ctx.tenantId,
          { title: `${existing ? 'Change' : 'Add'} workflow ${w.name}`, source: 'ai', ops: [op] },
          ctx.actor,
          resolved.version,
        );
        return { workflow: id, applied };
      },
    }),
  ];
}
