import { z } from 'zod';
import { OWNER_ROLE, roleInputSchema, roleKeySchema } from '@ew/platform/authz';
import type { ObjectModel } from '@ew/platform/data';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import type { RoleStore, MemberDirectory, AgentDirectory } from './ports';

/** Roles are workspace data: list them, define your own, remove unused ones. */
export function roleCommands(deps: {
  roles: RoleStore;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
}): AnyCommand[] {
  return [
    defineCommand({
      name: 'roles.list',
      title: 'Roles',
      description: 'The roles of this workspace and what each grants.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Roles', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.roles.roles(ctx.tenantId),
    }),
    defineCommand({
      name: 'roles.define',
      title: 'Define a role',
      description:
        'Create a role or change one (give the version you read). Grants say what holders may do per object or for all objects ("*"); hide lists fields of an object that they neither see nor change.',
      requires: 'manageRoles',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Roles > Edit', ai: true },
      input: z.object({ role: roleInputSchema, version: z.number().int().min(1).optional() }),
      handler: async (ctx, i) => {
        // Nobody hands out a workspace capability they do not hold themselves.
        for (const c of i.role.grants.capabilities) {
          if (!(await ctx.access.can(c))) throw new DomainError('FORBIDDEN', `You cannot grant ${c}: your own role does not have it`);
        }
        // Nor do they show to others, or through another role to themselves, a field kept from them.
        for (const m of (await deps.models(ctx.tenantId)).values()) {
          const kept = await ctx.access.hiddenFields(m.object.key);
          const open = [...kept].find((k) => i.role.grants.objects[m.object.key]?.hide?.includes(k) !== true);
          if (open !== undefined)
            throw new DomainError(
              'FORBIDDEN',
              `Your own role does not see ${open} of ${m.object.labelPlural}, so this one must hide it too`,
            );
        }
        return deps.roles.defineRole(ctx.tenantId, i.role, i.version);
      },
    }),
    defineCommand({
      name: 'roles.remove',
      title: 'Remove a role',
      description: 'Remove a role that nobody holds. Built-in roles stay.',
      requires: 'manageRoles',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Roles > Remove', ai: true },
      input: z.object({ key: roleKeySchema }),
      handler: async (ctx, i) => {
        await deps.roles.removeRole(ctx.tenantId, i.key);
        return { removed: true };
      },
    }),
  ];
}

/** Members and invitations. Only owners give or take the owner role. */
export function memberCommands(deps: { members: MemberDirectory; roles: RoleStore }): AnyCommand[] {
  const assertOwnerRules = async (ctx: CommandContext, roles: readonly (string | undefined)[]): Promise<void> => {
    if (roles.includes(OWNER_ROLE) && !(await ctx.access.holdsRole(OWNER_ROLE)))
      throw new DomainError('FORBIDDEN', 'Only an owner can give or take the owner role');
  };
  const actorUser = (ctx: CommandContext): string => {
    if (ctx.actor.type === 'user') return ctx.actor.id;
    if (ctx.actor.type === 'agent') return ctx.actor.onBehalfOf;
    throw new DomainError('FORBIDDEN', 'Only people and their agents manage members');
  };
  const change = async (ctx: CommandContext, userId: string, to: string | undefined): Promise<void> => {
    const current = (await deps.members.members(ctx.tenantId)).find((m) => m.user.id === userId);
    if (!current) throw new DomainError('NOT_FOUND', 'That person is not a member of this workspace');
    await assertOwnerRules(ctx, [current.role, to]);
    await deps.members.setRole(ctx.tenantId, userId, to);
    await deps.roles.settle();
  };
  return [
    defineCommand({
      name: 'members.list',
      title: 'Members',
      description: 'People in this workspace and their roles.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Members', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.members.members(ctx.tenantId),
    }),
    defineCommand({
      name: 'members.invite',
      title: 'Invite someone',
      description: 'Invite a person by email with a role. Returns the invitation token once, for the link.',
      requires: 'manageMembers',
      readOnly: false,
      ai: false,
      surfaces: { ui: 'Settings > Members > Invite', ai: true },
      input: z.object({ email: z.string().max(320), role: roleKeySchema }),
      handler: async (ctx, i) => {
        await assertOwnerRules(ctx, [i.role]);
        return deps.members.invite(ctx.tenantId, actorUser(ctx), i.email, i.role);
      },
    }),
    defineCommand({
      name: 'members.setRole',
      title: 'Change a role',
      description: "Change a member's role.",
      requires: 'manageMembers',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Members > Role', ai: true },
      input: z.object({ userId: z.uuid(), role: roleKeySchema }),
      handler: async (ctx, i) => {
        await change(ctx, i.userId, i.role);
        return { role: i.role };
      },
    }),
    defineCommand({
      name: 'members.remove',
      title: 'Remove a member',
      description: 'Remove a person from this workspace. A workspace always keeps an owner.',
      requires: 'manageMembers',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Members > Remove', ai: true },
      input: z.object({ userId: z.uuid() }),
      handler: async (ctx, i) => {
        await change(ctx, i.userId, undefined);
        return { removed: true };
      },
    }),
  ];
}

/**
 * Agents: credentials people create for AI clients (MCP) and automations. An agent acts for the
 * person who made it, with its own role, and is allowed only what both are allowed.
 */
export function agentCommands(deps: { agents: AgentDirectory; roles: RoleStore }): AnyCommand[] {
  const person = (ctx: CommandContext): string => {
    if (ctx.actor.type !== 'user') throw new DomainError('FORBIDDEN', 'Only people create and manage agents');
    return ctx.actor.id;
  };
  return [
    defineCommand({
      name: 'agents.create',
      title: 'Create an agent',
      description: 'Create an agent that acts for you with a role. Returns its token once.',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Agents > New', ai: true },
      input: z.object({ name: z.string().max(80), role: roleKeySchema, expiresAt: z.iso.datetime().optional() }),
      handler: async (ctx, i) => {
        const r = await deps.agents.createAgent({
          tenantId: ctx.tenantId,
          userId: person(ctx),
          name: i.name,
          role: i.role,
          ...(i.expiresAt ? { expiresAt: i.expiresAt } : {}),
        });
        await deps.roles.settle();
        return r;
      },
    }),
    defineCommand({
      name: 'agents.list',
      title: 'Agents',
      description: 'Your agents; everyone’s if you manage members.',
      requires: 'member',
      readOnly: true,
      ai: true,
      forPeople: true,
      surfaces: { ui: 'Settings > Agents', ai: true },
      input: z.object({}),
      handler: async (ctx) => deps.agents.agents(ctx.tenantId, (await ctx.access.can('manageMembers')) ? undefined : person(ctx)),
    }),
    defineCommand({
      name: 'agents.revoke',
      title: 'Revoke an agent',
      description: 'Stop an agent at once. You can revoke your own; members managers can revoke any.',
      requires: 'member',
      readOnly: false,
      ai: false,
      destructive: true,
      forPeople: true,
      surfaces: { ui: 'Settings > Agents > Revoke', ai: true },
      input: z.object({ agentId: z.uuid() }),
      handler: async (ctx, i) => {
        const me = person(ctx);
        const mine = (await deps.agents.agents(ctx.tenantId, me)).some((a) => a.id === i.agentId);
        if (!mine && !(await ctx.access.can('manageMembers'))) throw new DomainError('NOT_FOUND', 'No such agent');
        await deps.agents.revokeAgent(ctx.tenantId, i.agentId);
        await deps.roles.settle();
        return { revoked: true };
      },
    }),
  ];
}
