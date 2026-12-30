import { z } from 'zod';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';

export interface NotificationsPort {
  list(tenantId: string, userId: string): Promise<{ items: unknown[]; unread: number }>;
  markRead(tenantId: string, userId: string, ids: readonly string[] | undefined): Promise<number>;
}

const personOf = (actor: CommandContext['actor']): string => {
  if (actor.type === 'user') return actor.id;
  if (actor.type === 'agent') return actor.onBehalfOf;
  throw new DomainError('FORBIDDEN', 'Only people have notifications');
};

/** Each person's notifications in this workspace (ADR 0036): approvals, and what happens to records of theirs (ADR 0054). */
export function notificationCommands(deps: { notifications: NotificationsPort }): AnyCommand[] {
  return [
    defineCommand({
      name: 'notifications.list',
      title: 'My notifications',
      description:
        'Your newest notifications in this workspace (approvals, records assigned to you or shared with you, stage changes, reminders, messages from workflows and workflows that failed) and how many are unread.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Sidebar > Notifications', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.notifications.list(ctx.tenantId, personOf(ctx.actor)),
    }),
    defineCommand({
      name: 'notifications.read',
      title: 'Mark notifications read',
      description: 'Mark some of your notifications read, or all of them when no ids are given.',
      requires: 'member',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Sidebar > Notifications > Mark all read', ai: true },
      input: z.object({ ids: z.array(z.uuid()).max(100).optional() }),
      handler: async (ctx, i) => ({ marked: await deps.notifications.markRead(ctx.tenantId, personOf(ctx.actor), i.ids) }),
    }),
  ];
}
