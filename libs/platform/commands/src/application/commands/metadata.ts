import { z } from 'zod';
import { changeSetInputSchema, componentTypeSchema, PROPS_SCHEMA_BY_TYPE } from '@ew/shared/contracts';
import { CAPABILITIES } from '@ew/platform/authz';
import { memberMetadata } from '../../domain/member-metadata';
import { aboutObject, outline } from '../../domain/outline';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { opens } from '../opens';
import type { MetadataPipeline } from './ports';

/** Without the reports kept to other roles. */
async function openTo<C extends { readonly type: string; readonly props: Readonly<Record<string, unknown>> }>(
  ctx: CommandContext,
  components: readonly C[],
): Promise<C[]> {
  const open = await Promise.all(components.map(async (c) => c.type !== 'report' || (await opens(ctx, c.props))));
  return components.filter((_, i) => open[i]);
}

/** Metadata commands: every customization, by a person or the AI, goes through the change pipeline. */
export function metadataCommands(deps: { pipeline: MetadataPipeline }): AnyCommand[] {
  return [
    defineCommand({
      name: 'metadata.resolved',
      title: 'Workspace metadata',
      description:
        'The objects, fields, views, status flows and pages of this workspace after layering, with the layer behind each property. People who manage metadata also get formulas, workflow steps and the workspace’s own layer.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Every page (what objects and fields exist)', ai: true },
      input: z.object({
        brief: z.boolean().optional().describe('Only the objects with their fields and stages, and the names of the rest'),
        object: z.string().max(80).optional().describe('Only what is about this object, such as "custom.order"'),
      }),
      handler: async (ctx, i) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const manages = await ctx.access.can('manageMetadata');
        const { object } = i;
        const open = manages ? r.components : await openTo(ctx, memberMetadata(r.components));
        const components = object === undefined ? open : aboutObject(open, object);
        if (i.brief === true) return { version: r.version, ...outline(components) };
        if (manages && object === undefined) return r;
        return { version: r.version, modules: r.modules, components, tenantEntries: [] };
      },
    }),
    defineCommand({
      name: 'metadata.schema',
      title: 'How a component is written',
      description:
        'The JSON schema of the properties of one kind of component (object, field, flow, model, view, report, document and so on), for the changes metadata.check and metadata.apply take.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Builder', ai: true },
      input: z.object({ type: componentTypeSchema }),
      handler: (_ctx, i) => Promise.resolve(z.toJSONSchema(PROPS_SCHEMA_BY_TYPE[i.type], { unrepresentable: 'any', io: 'input' })),
    }),
    defineCommand({
      name: 'workspace.myAccess',
      title: 'What you may do',
      description:
        'Your workspace capabilities, the objects you may create records of, those your role does not open at all, and the fields your role does not see, to show only actions you can take.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Every page (which actions to show)', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const capabilities: string[] = [];
        for (const c of CAPABILITIES) if (await ctx.access.can(c)) capabilities.push(c);
        const keys = r.components.flatMap((c) => (c.type === 'object' && typeof c.props['key'] === 'string' ? [c.props['key']] : []));
        const objects = await Promise.all(
          keys.map(async (key) => {
            const creates = await ctx.access.canCreate(key);
            const scope = creates ? undefined : await ctx.access.readScope(key);
            return {
              key,
              creates,
              closed: scope !== undefined && !scope.all && scope.ownedBy === undefined && scope.ids.length === 0,
              hides: [...(await ctx.access.hiddenFields(key))],
            };
          }),
        );
        return {
          capabilities,
          canCreate: objects.filter((o) => o.creates).map((o) => o.key),
          closed: objects.filter((o) => o.closed).map((o) => o.key),
          hidden: Object.fromEntries(objects.filter((o) => o.hides.length > 0).map((o) => [o.key, o.hides])),
        };
      },
    }),
    defineCommand({
      name: 'metadata.check',
      title: 'Check a change',
      description: 'Check a change set against the whole workspace without applying it.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Builder > Review changes', ai: true },
      input: z.object({ changeSet: changeSetInputSchema }),
      handler: (ctx, i) => deps.pipeline.check(ctx.tenantId, i.changeSet),
    }),
    defineCommand({
      name: 'metadata.apply',
      title: 'Apply a change',
      description: 'Apply a checked change set as the next metadata version.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Builder > Apply', ai: true },
      input: z.object({ changeSet: changeSetInputSchema, expectedVersion: z.number().int().min(0) }),
      handler: (ctx, i) => deps.pipeline.apply(ctx.tenantId, i.changeSet, ctx.actor, i.expectedVersion),
    }),
    defineCommand({
      name: 'metadata.history',
      title: 'Change history',
      description: 'Every applied metadata version with who made it.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Builder > History', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.pipeline.history(ctx.tenantId),
    }),
    defineCommand({
      name: 'metadata.rollback',
      title: 'Roll back',
      description: 'Restore an earlier metadata version as a new, fully checked version.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Builder > History > Restore', ai: true },
      input: z.object({
        toVersion: z.number().int().min(1),
        expectedVersion: z.number().int().min(1),
        approveDestructive: z.boolean().optional().describe('Also delete the data of fields and objects added since that version'),
      }),
      handler: (ctx, i) => deps.pipeline.rollback(ctx.tenantId, i.toVersion, ctx.actor, i.expectedVersion, i.approveDestructive),
    }),
  ];
}
