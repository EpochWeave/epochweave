import type { z } from 'zod';
import type { Actor } from '@ew/shared/contracts';
import type { Access, Capability, RecordAction } from '@ew/platform/authz';

/** The permission checks a command can make (see @ew/platform/authz). */
export type CommandAccess = Pick<
  Access,
  | 'can'
  | 'assertCan'
  | 'canCreate'
  | 'assertCanCreate'
  | 'canRecord'
  | 'assertRecord'
  | 'readScope'
  | 'hiddenFields'
  | 'share'
  | 'unshare'
  | 'shares'
  | 'holdsRole'
  | 'holdsAnyRole'
  | 'canRecords'
  | 'actsOnSome'
>;

export interface CommandContext {
  readonly tenantId: string;
  readonly actor: Actor;
  /** Checks for this actor in this workspace. For an agent, the intersection with its user's access. */
  readonly access: CommandAccess;
  /** Where a command that takes a while says how far it is, when someone is watching. Nothing depends on it being heard. */
  readonly progress?: (part: Readonly<Record<string, unknown>>) => void;
}

/**
 * What the bus checks before running a command: a workspace capability, or only membership
 * (the handler then checks the records it touches, which the bus cannot know in advance).
 */
export type CommandRequirement = Capability | 'member';

export interface CommandDefinition<I = unknown, O = unknown> {
  /** Dotted name, e.g. "records.create". */
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly requires: CommandRequirement;
  readonly input: z.ZodType<I>;
  /** Reads only; safe to retry and to expose as GET. */
  readonly readOnly: boolean;
  /**
   * Whether the in-app assistant may use it (ADR 0037). Reads run when it asks; changes are only
   * proposed, and run when the person confirms. False for what the assistant must never touch:
   * access, secrets, AI settings, workspace settings and deletion, and setup changes (those go
   * through Build with AI).
   */
  readonly ai: boolean;
  /**
   * Deletes, cancels, changes who can see something, or decides on someone's behalf. The
   * assistant's confirmation names every record and says it may not be undone.
   */
  readonly destructive?: boolean;
  /** The one thing it does to records. A caller whose role allows it on no object is not offered the command. */
  readonly acts?: RecordAction;
  /**
   * For someone at a screen: their own layout and sign-ins, secrets, keys, files from their device. AI apps
   * are not offered it, because it is of no use to them or not theirs to do.
   */
  readonly forPeople?: boolean;
  /**
   * How a proposed run reads on the assistant's confirmation card, when that depends on the input
   * (such as which connector action it runs). Throws a DomainError when the input would not run.
   */
  preview?(ctx: CommandContext, input: I): Promise<{ readonly title?: string; readonly destructive?: boolean }>;
  /** Where people reach it in the UI, and whether AI agents and MCP clients can call it. Both are required. */
  readonly surfaces: { readonly ui: string; readonly ai: boolean };
  handler(ctx: CommandContext, input: I): Promise<O>;
}

/** A command of any input and output, as the registry holds it. */
export interface AnyCommand extends Omit<CommandDefinition, 'input' | 'handler' | 'preview'> {
  readonly input: z.ZodType;
  handler(ctx: CommandContext, input: never): Promise<unknown>;
  preview?(ctx: CommandContext, input: never): Promise<{ readonly title?: string; readonly destructive?: boolean }>;
}

export function defineCommand<I, O>(def: CommandDefinition<I, O>): CommandDefinition<I, O> {
  if (!/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/.test(def.name)) throw new Error(`Invalid command name "${def.name}"`);
  return def;
}
