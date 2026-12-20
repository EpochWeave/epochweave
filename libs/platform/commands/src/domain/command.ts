import type { z } from 'zod';
import type { Actor } from '@ew/shared/contracts';
import type { Role } from '@ew/platform/identity';

/** What a command may do. Roles grant permissions; agents get at most their user's. */
export const PERMISSIONS = ['read', 'write', 'manageMetadata', 'manageMembers'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: ['read', 'write', 'manageMetadata', 'manageMembers'],
  admin: ['read', 'write', 'manageMetadata', 'manageMembers'],
  member: ['read', 'write'],
  viewer: ['read'],
};

export interface CommandContext {
  readonly tenantId: string;
  readonly actor: Actor;
  /** The (human) user's role in the workspace. For an agent, the role of the user it acts for. */
  readonly role: Role;
  /** An agent's assigned scope. Effective permissions are the intersection with the role's. */
  readonly agentScope?: readonly Permission[];
}

export interface CommandDefinition<I = unknown, O = unknown> {
  /** Dotted name, e.g. "records.create". */
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly permission: Permission;
  readonly input: z.ZodType<I>;
  /** Reads only; safe to retry and to expose as GET. */
  readonly readOnly: boolean;
  /** Where people reach it in the UI, and whether AI agents and MCP clients can call it. Both are required. */
  readonly surfaces: { readonly ui: string; readonly ai: boolean };
  handler(ctx: CommandContext, input: I): Promise<O>;
}

/** A command of any input and output, as the registry holds it. */
export interface AnyCommand extends Omit<CommandDefinition, 'input' | 'handler'> {
  readonly input: z.ZodType;
  handler(ctx: CommandContext, input: never): Promise<unknown>;
}

export function defineCommand<I, O>(def: CommandDefinition<I, O>): CommandDefinition<I, O> {
  if (!/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/.test(def.name)) throw new Error(`Invalid command name "${def.name}"`);
  return def;
}

export function effectivePermissions(ctx: CommandContext): Permission[] {
  const fromRole = ROLE_PERMISSIONS[ctx.role];
  if (ctx.actor.type !== 'agent') return [...fromRole];
  const scope = ctx.agentScope ?? [];
  return fromRole.filter((p) => scope.includes(p));
}
