import { z } from 'zod';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../domain/command';

export interface DeletionInfo {
  readonly requestedAt: string;
  readonly dueAt: string;
  readonly requestedBy: string | null;
}

/** A workspace's end of life (ADR 0034), implemented by the server. */
export interface LifecyclePort {
  deletion(tenantId: string): Promise<DeletionInfo | null>;
  requestDeletion(tenantId: string, userId: string, confirmName: string): Promise<DeletionInfo>;
  cancelDeletion(tenantId: string): Promise<void>;
  isOwner(tenantId: string, userId: string): Promise<boolean>;
}

/** Only a person who owns the workspace decides its end; never an agent, even one acting for an owner. */
async function owner(deps: { lifecycle: LifecyclePort }, ctx: CommandContext): Promise<string> {
  if (ctx.actor.type !== 'user' || !(await deps.lifecycle.isOwner(ctx.tenantId, ctx.actor.id)))
    throw new DomainError('FORBIDDEN', 'Only the workspace’s owners can delete it or cancel its deletion');
  return ctx.actor.id;
}

export function lifecycleCommands(deps: { lifecycle: LifecyclePort }): AnyCommand[] {
  return [
    defineCommand({
      name: 'workspace.deletion',
      title: 'Workspace deletion',
      description: 'Whether the workspace is set to be deleted, and when.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > General', ai: false },
      input: z.object({}),
      handler: async (ctx) => ({ deletion: await deps.lifecycle.deletion(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'workspace.requestDeletion',
      title: 'Delete the workspace',
      description: 'Delete the workspace and everything in it after a 30-day wait; every owner is emailed and can cancel.',
      requires: 'manageMembers',
      readOnly: false,
      ai: false,
      destructive: true,
      forPeople: true,
      surfaces: { ui: 'Settings > General', ai: false },
      input: z.object({ confirmName: z.string().max(200) }),
      handler: async (ctx, i) => ({ deletion: await deps.lifecycle.requestDeletion(ctx.tenantId, await owner(deps, ctx), i.confirmName) }),
    }),
    defineCommand({
      name: 'workspace.cancelDeletion',
      title: 'Keep the workspace',
      description: 'Cancel a requested deletion.',
      requires: 'manageMembers',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > General', ai: false },
      input: z.object({}),
      handler: async (ctx) => {
        await owner(deps, ctx);
        await deps.lifecycle.cancelDeletion(ctx.tenantId);
        return { deletion: null };
      },
    }),
  ];
}
