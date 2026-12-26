import { z } from 'zod';
import { workflowPropsSchema, type ChangeOp } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand } from '../../domain/command';
import type { MetadataPipeline } from './ports';

/** A workflow as written, or a validation error saying where it is wrong. */
function parseWorkflow(raw: unknown): ReturnType<typeof workflowPropsSchema.parse> {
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
export function workflowBuilderCommands(deps: { pipeline: MetadataPipeline }): AnyCommand[] {
  return [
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
