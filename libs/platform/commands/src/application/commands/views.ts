import { z } from 'zod';
import type { LayerEntry } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { checkInterfaceUse, type InterfacesPort } from './interfaces';
import { objectKey, version } from './schemas';
import { opens } from '../opens';
import type { MetadataPipeline } from './ports';

/** Personal views (implemented by @ew/platform/data). */
export interface PersonalViewsPort {
  list(tenantId: string, userId: string, object: string): Promise<{ id: string; object: string; props: unknown; version: number }[]>;
  save(tenantId: string, userId: string, input: { id?: string; version?: number; props: unknown }): Promise<unknown>;
  remove(tenantId: string, userId: string, id: string): Promise<void>;
}

const viewIdSchema = z.string().regex(/^view:[a-zA-Z0-9._-]{3,160}$/);

/**
 * Views: workspace views are `view` metadata components (so modules ship them, workspaces patch
 * them, and every change is a version that can be rolled back); personal views belong to one
 * person. Saving a workspace view needs the manageViews capability.
 */
export function viewCommands(deps: { pipeline: MetadataPipeline; personal: PersonalViewsPort }): AnyCommand[] {
  const person = (ctx: CommandContext): string => {
    const id = ctx.actor.type === 'user' ? ctx.actor.id : ctx.actor.type === 'agent' ? ctx.actor.onBehalfOf : undefined;
    if (id === undefined) throw new DomainError('FORBIDDEN', 'Only people and their agents have personal views');
    return id;
  };
  const props = z.record(z.string(), z.unknown());
  return [
    defineCommand({
      name: 'views.list',
      title: 'Views of an object',
      description: 'The workspace views of an object and your own, and whether you may change workspace views.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Object list > Views', ai: true },
      input: z.object({ object: objectKey }),
      handler: async (ctx, i) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const workspace = r.components
          .filter((c) => c.type === 'view' && c.props['object'] === i.object && c.props['hidden'] !== true)
          .map((c) => ({ id: c.id, props: c.props, definedBy: c.definedBy }));
        return {
          metadataVersion: r.version,
          canManage: await ctx.access.can('manageViews'),
          workspace,
          personal: await deps.personal.list(ctx.tenantId, person(ctx), i.object),
        };
      },
    }),
    defineCommand({
      name: 'views.save',
      title: 'Save a view',
      description:
        'Save a view for yourself, or for everyone in the workspace (needs manageViews). A workspace view from a module is kept as a workspace change on top of it.',
      requires: 'member',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Object list > View bar > Save', ai: true },
      input: z.discriminatedUnion('visibility', [
        z.object({ visibility: z.literal('personal'), id: z.uuid().optional(), version: z.number().int().min(1).optional(), props }),
        z.object({ visibility: z.literal('workspace'), id: viewIdSchema, props, expectedVersion: z.number().int().min(0) }),
      ]),
      handler: async (ctx, i) => {
        if (i.visibility === 'personal') {
          return deps.personal.save(ctx.tenantId, person(ctx), {
            props: i.props,
            ...(i.id !== undefined ? { id: i.id } : {}),
            ...(i.version !== undefined ? { version: i.version } : {}),
          });
        }
        if (!(await ctx.access.can('manageViews')))
          throw new DomainError('FORBIDDEN', 'Saving views for the whole workspace needs the "manageViews" capability', {
            capability: 'manageViews',
          });
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const existing = r.components.find((c) => c.id === i.id);
        if (existing && existing.type !== 'view') throw new DomainError('VALIDATION_FAILED', `${i.id} is not a view`);
        let entry: LayerEntry;
        if (!existing || existing.definedBy === 'tenant') {
          entry = { op: 'define', id: i.id, type: 'view', props: i.props };
        } else {
          // A module's view: patch its properties; elements merge one by one.
          const { elements, ...rest } = i.props;
          const next = Array.isArray(elements) ? (elements as Record<string, unknown>[]) : [];
          const before = Array.isArray(existing.props['elements']) ? (existing.props['elements'] as { id: string }[]) : [];
          const kept = new Set(next.map((e) => e['id']));
          entry = {
            op: 'patch',
            id: i.id,
            props: Object.fromEntries(Object.entries(rest).filter(([k]) => k !== 'object' && k !== 'kind')),
            elements: next,
            removeElements: before.map((e) => e.id).filter((id) => !kept.has(id)),
          };
        }
        const title = typeof i.props['name'] === 'string' ? i.props['name'] : i.id;
        return deps.pipeline.apply(
          ctx.tenantId,
          { title: `Save view ${title}`, source: ctx.actor.type === 'agent' ? 'ai' : 'user', ops: [{ op: 'upsertEntry', entry }] },
          ctx.actor,
          i.expectedVersion,
        );
      },
    }),
    defineCommand({
      name: 'views.remove',
      title: 'Delete a view',
      description:
        'Delete one of your views, or a workspace view this workspace made (needs manageViews). Module views can only be hidden.',
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
      surfaces: { ui: 'Object list > Views > Delete', ai: true },
      input: z.discriminatedUnion('visibility', [
        z.object({ visibility: z.literal('personal'), id: z.uuid() }),
        z.object({ visibility: z.literal('workspace'), id: viewIdSchema, expectedVersion: z.number().int().min(0) }),
      ]),
      handler: async (ctx, i) => {
        if (i.visibility === 'personal') {
          await deps.personal.remove(ctx.tenantId, person(ctx), i.id);
          return { removed: true };
        }
        if (!(await ctx.access.can('manageViews')))
          throw new DomainError('FORBIDDEN', 'Deleting workspace views needs the "manageViews" capability', { capability: 'manageViews' });
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const existing = r.components.find((c) => c.id === i.id && c.type === 'view');
        if (!existing) throw new DomainError('NOT_FOUND', 'No such view');
        const op =
          existing.definedBy === 'tenant'
            ? ({ op: 'removeEntry', id: i.id } as const)
            : ({ op: 'upsertEntry', entry: { op: 'patch', id: i.id, props: { hidden: true } } } as const);
        await deps.pipeline.apply(ctx.tenantId, { title: `Delete view ${i.id}`, source: 'user', ops: [op] }, ctx.actor, i.expectedVersion);
        return { removed: true };
      },
    }),
  ];
}

/**
 * Workspace layouts, the sidebar and screens: `layout`, `navigation` and `screen` metadata,
 * changed in edit mode. Like workspace views they need manageViews. A module's component is
 * patched element by element, so the workspace keeps its changes across module upgrades.
 */
export function layoutCommands(deps: { pipeline: MetadataPipeline; interfaces: InterfacesPort }): AnyCommand[] {
  const props = z.record(z.string(), z.unknown());
  const kinds = [
    {
      name: 'layouts.save',
      type: 'layout',
      title: 'Save a record layout',
      id: /^layout:[a-zA-Z0-9._-]{3,160}$/,
      ui: 'Record > Edit layout > Save',
    },
    {
      name: 'navigation.save',
      type: 'navigation',
      title: 'Save the sidebar',
      id: /^navigation:workspace$/,
      ui: 'Sidebar > Edit navigation > Save',
    },
    {
      name: 'screens.save',
      type: 'screen',
      title: 'Save a screen',
      id: /^screen:[a-zA-Z0-9._-]{3,160}$/,
      ui: 'Screen > Edit screen > Save',
    },
    {
      name: 'reports.save',
      type: 'report',
      title: 'Save a report',
      id: /^report:[a-zA-Z0-9._-]{3,160}$/,
      ui: 'Report > Edit > Save report',
    },
  ] as const;
  const saves = kinds.map((k) =>
    defineCommand({
      name: k.name,
      title: k.title,
      description: `${k.title} for the whole workspace (needs manageViews). Every record, person and screen using it changes. A module's ${k.type} is kept as a workspace change on top of it.`,
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: k.ui, ai: true },
      input: z.object({ id: z.string().regex(k.id), props, expectedVersion: z.number().int().min(0) }),
      handler: async (ctx, i) => {
        if (!(await ctx.access.can('manageViews')))
          throw new DomainError('FORBIDDEN', `Changing the workspace's ${k.type} needs the "manageViews" capability`, {
            capability: 'manageViews',
          });
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const existing = r.components.find((c) => c.id === i.id);
        // Someone else's roles keep it: to them it is not there, so it is not theirs to replace.
        if (existing && !(await opens(ctx, existing.props))) throw new DomainError('NOT_FOUND', `This workspace has no ${k.type} ${i.id}`);
        if (existing && existing.type !== k.type) throw new DomainError('VALIDATION_FAILED', `${i.id} is not a ${k.type}`);
        if (i.props['interface'] !== undefined) await checkInterfaceUse(deps.interfaces, r.components, i.props['interface']);
        let entry: LayerEntry;
        if (!existing || existing.definedBy === 'tenant') {
          entry = { op: 'define', id: i.id, type: k.type, props: i.props };
        } else {
          const { elements, ...rest } = i.props;
          const next = Array.isArray(elements) ? (elements as Record<string, unknown>[]) : [];
          const before = Array.isArray(existing.props['elements']) ? (existing.props['elements'] as { id: string }[]) : [];
          const kept = new Set(next.map((e) => e['id']));
          entry = {
            op: 'patch',
            id: i.id,
            ...(Object.keys(rest).length > 0 ? { props: rest } : {}),
            elements: next,
            removeElements: before.map((e) => e.id).filter((id) => !kept.has(id)),
          };
        }
        const name = typeof i.props['name'] === 'string' ? i.props['name'] : i.id;
        return deps.pipeline.apply(
          ctx.tenantId,
          { title: `${k.title}: ${name}`, source: ctx.actor.type === 'agent' ? 'ai' : 'user', ops: [{ op: 'upsertEntry', entry }] },
          ctx.actor,
          i.expectedVersion,
        );
      },
    }),
  );
  return [
    ...saves,
    defineCommand({
      name: 'reports.remove',
      title: 'Delete a report',
      description:
        "Delete a report that this workspace made (needs manageViews). The records it is about stay. A module's report cannot be deleted.",
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
      surfaces: { ui: 'Report > More report actions > Delete report', ai: true },
      input: z.object({ id: z.string().regex(/^report:[a-zA-Z0-9._-]{3,160}$/), expectedVersion: z.number().int().min(0) }),
      handler: async (ctx, i) => {
        if (!(await ctx.access.can('manageViews')))
          throw new DomainError('FORBIDDEN', 'Deleting a report needs the "manageViews" capability', { capability: 'manageViews' });
        const report = (await deps.pipeline.resolved(ctx.tenantId)).components.find((c) => c.id === i.id && c.type === 'report');
        if (!report || !(await opens(ctx, report.props))) throw new DomainError('NOT_FOUND', `This workspace has no report ${i.id}`);
        if (report.definedBy !== 'tenant')
          throw new DomainError(
            'VALIDATION_FAILED',
            'A module brought this report, so it cannot be deleted. Unpin it to keep it off the sidebar.',
          );
        const name = typeof report.props['name'] === 'string' ? report.props['name'] : i.id;
        return deps.pipeline.apply(
          ctx.tenantId,
          { title: `Delete report: ${name}`, source: ctx.actor.type === 'agent' ? 'ai' : 'user', ops: [{ op: 'removeEntry', id: i.id }] },
          ctx.actor,
          i.expectedVersion,
        );
      },
    }),
    defineCommand({
      name: 'layouts.use',
      title: 'Choose the layout of an object',
      description:
        'Make an object use a record layout (needs manageViews), for example to let quotes share the invoice layout. Without a layout the page is generated from the fields.',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Record > Edit layout > Layout used', ai: true },
      input: z.object({
        object: objectKey,
        layout: z
          .string()
          .regex(/^layout:[a-zA-Z0-9._-]{3,160}$/)
          .nullable(),
        expectedVersion: z.number().int().min(0),
      }),
      handler: async (ctx, i) => {
        if (!(await ctx.access.can('manageViews')))
          throw new DomainError('FORBIDDEN', 'Choosing layouts needs the "manageViews" capability', { capability: 'manageViews' });
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const id = `object:${i.object}`;
        const existing = r.components.find((c) => c.id === id);
        if (!existing) throw new DomainError('NOT_FOUND', `No object ${i.object}`);
        const props = { ...existing.props };
        if (i.layout === null) delete props['layout'];
        else props['layout'] = i.layout;
        if (existing.definedBy !== 'tenant' && i.layout === null)
          throw new DomainError('VALIDATION_FAILED', `${i.object} comes from a module; choose another layout instead of none`);
        const entry: LayerEntry =
          existing.definedBy === 'tenant' ? { op: 'define', id, type: 'object', props } : { op: 'patch', id, props: { layout: i.layout } };
        return deps.pipeline.apply(
          ctx.tenantId,
          { title: `Layout of ${i.object}`, source: ctx.actor.type === 'agent' ? 'ai' : 'user', ops: [{ op: 'upsertEntry', entry }] },
          ctx.actor,
          i.expectedVersion,
        );
      },
    }),
  ];
}
