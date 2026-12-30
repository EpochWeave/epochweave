import { z } from 'zod';
import { changeSetInputSchema } from '@ew/shared/contracts';
import { CAPABILITIES } from '@ew/platform/authz';
import { memberMetadata } from '../../domain/member-metadata';
import { defineCommand, type AnyCommand } from '../../domain/command';
import type { MetadataPipeline } from './ports';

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
      input: z.object({}),
      handler: async (ctx) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        if (await ctx.access.can('manageMetadata')) return r;
        return {
          version: r.version,
          modules: r.modules,
          components: memberMetadata(r.components),
          tenantEntries: [],
        };
      },
    }),
    defineCommand({
      name: 'workspace.myAccess',
      title: 'What you may do',
      description:
        'Your workspace capabilities, the objects you may create records of, and the fields your role does not see, to show only actions you can take.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Every page (which actions to show)', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const capabilities: string[] = [];
        for (const c of CAPABILITIES) if (await ctx.access.can(c)) capabilities.push(c);
        const canCreate: string[] = [];
        const hidden: Record<string, string[]> = {};
        for (const c of r.components) {
          const key = c.type === 'object' ? c.props['key'] : undefined;
          if (typeof key === 'string' && (await ctx.access.canCreate(key))) canCreate.push(key);
          const fields = typeof key === 'string' ? await ctx.access.hiddenFields(key) : new Set<string>();
          if (typeof key === 'string' && fields.size > 0) hidden[key] = [...fields];
        }
        return { capabilities, canCreate, hidden };
      },
    }),
    defineCommand({
      name: 'metadata.check',
      title: 'Check a change',
      description: 'Check a change set against the whole workspace without applying it.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Builder > Review changes', ai: true },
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
      surfaces: { ui: 'Builder > Apply', ai: true },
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
      surfaces: { ui: 'Builder > History', ai: true },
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
      surfaces: { ui: 'Builder > History > Restore', ai: true },
      input: z.object({
        toVersion: z.number().int().min(1),
        expectedVersion: z.number().int().min(1),
        approveDestructive: z.boolean().optional().describe('Also delete the data of fields and objects added since that version'),
      }),
      handler: (ctx, i) => deps.pipeline.rollback(ctx.tenantId, i.toVersion, ctx.actor, i.expectedVersion, i.approveDestructive),
    }),
  ];
}
