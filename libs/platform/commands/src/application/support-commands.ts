import { z } from 'zod';
import type { Actor } from '@ew/shared/contracts';
import { DomainError, isUuid } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../domain/command';

export interface SupportRequestInfo {
  readonly id: string;
  readonly staffName: string;
  readonly reason: string;
  readonly hours: number;
  readonly status: 'requested' | 'approved' | 'declined' | 'ended' | 'expired';
  readonly requestedAt: string;
  readonly decidedAt?: string;
  readonly expiresAt?: string;
}

export interface SupportActivity {
  readonly at: string;
  readonly staffName: string;
  readonly action: string;
  readonly reason: string;
}

/** Support access the workspace's owners decide (ADR 0031), implemented by the server. */
export interface SupportPort {
  list(tenantId: string): Promise<SupportRequestInfo[]>;
  decide(tenantId: string, grantId: string, userId: string, approve: boolean): Promise<SupportRequestInfo>;
  end(tenantId: string, grantId: string): Promise<SupportRequestInfo>;
  activity(tenantId: string): Promise<SupportActivity[]>;
  isOwner(tenantId: string, userId: string): Promise<boolean>;
}

const grantId = z.string().refine(isUuid, 'not a request id');

/** Only a person who owns the workspace answers; never an agent, even one acting for an owner. */
async function owner(deps: { support: SupportPort }, ctx: CommandContext): Promise<string> {
  const a: Actor = ctx.actor;
  if (a.type !== 'user' || !(await deps.support.isOwner(ctx.tenantId, a.id)))
    throw new DomainError('FORBIDDEN', 'Only the workspace’s owners decide who from EpochWeave may look inside it');
  return a.id;
}

export function supportCommands(deps: { support: SupportPort }): AnyCommand[] {
  return [
    defineCommand({
      name: 'support.requests',
      title: 'Support access',
      description: 'Requests from EpochWeave support to look at this workspace’s setup, and access given.',
      requires: 'manageMembers',
      readOnly: true,
      ai: true,
      forPeople: true,
      surfaces: { ui: 'Settings > Support access', ai: false },
      input: z.object({}),
      handler: async (ctx) => {
        await owner(deps, ctx);
        return { requests: await deps.support.list(ctx.tenantId) };
      },
    }),
    defineCommand({
      name: 'support.decide',
      title: 'Answer a support access request',
      description: 'Approve or decline a request from EpochWeave support. Approved access is read-only and ends after the hours asked.',
      requires: 'manageMembers',
      readOnly: false,
      ai: false,
      destructive: true,
      forPeople: true,
      surfaces: { ui: 'Settings > Support access', ai: false },
      input: z.object({ request: grantId, approve: z.boolean() }),
      handler: async (ctx, i) => ({ request: await deps.support.decide(ctx.tenantId, i.request, await owner(deps, ctx), i.approve) }),
    }),
    defineCommand({
      name: 'support.end',
      title: 'End support access',
      description: 'End access given to EpochWeave support before its time runs out.',
      requires: 'manageMembers',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Support access', ai: false },
      input: z.object({ request: grantId }),
      handler: async (ctx, i) => {
        await owner(deps, ctx);
        return { request: await deps.support.end(ctx.tenantId, i.request) };
      },
    }),
    defineCommand({
      name: 'support.activity',
      title: 'What EpochWeave staff did here',
      description: 'Everything EpochWeave staff did in or about this workspace: requests, reads under access, suspension.',
      requires: 'manageMembers',
      readOnly: true,
      ai: true,
      forPeople: true,
      surfaces: { ui: 'Settings > Support access', ai: false },
      input: z.object({}),
      handler: async (ctx) => {
        await owner(deps, ctx);
        return { activity: await deps.support.activity(ctx.tenantId) };
      },
    }),
  ];
}
