import { DomainError } from '@ew/shared/utils';
import type { AnyCommand, CommandAccess, CommandContext } from '../domain/command';

export class CommandRegistry {
  private readonly commands = new Map<string, AnyCommand>();

  register(...defs: AnyCommand[]): this {
    for (const d of defs) {
      if (this.commands.has(d.name)) throw new Error(`Command "${d.name}" is registered twice`);
      this.commands.set(d.name, d);
    }
    return this;
  }

  get(name: string): AnyCommand | undefined {
    return this.commands.get(name);
  }

  list(): AnyCommand[] {
    return [...this.commands.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}

const TAKES_AWAY = /\.(delete|remove|forget|void|revoke|unshare|purge|uninstall|clear|reset|rollback|discard|signOut|cancel$)/i;

/** Every command needs a UI path and an AI/MCP exposure: no AI-only and no UI-only features. */
export function parityIssues(registry: CommandRegistry): string[] {
  const out: string[] = [];
  for (const c of registry.list()) {
    if (c.surfaces.ui.trim() === '') out.push(`${c.name} has no UI path`);
    if (!c.surfaces.ai) out.push(`${c.name} is not available to AI agents and MCP`);
    // Whoever offers it, the assistant or an AI app, asks the person first when it says so.
    if (!c.readOnly && TAKES_AWAY.test(c.name) && c.destructive !== true)
      out.push(`${c.name} deletes or takes something away: mark it destructive`);
  }
  return out;
}

/**
 * The commands an AI app is offered: those its role could run at all. It keeps the list short to read, and
 * is not what protects the data: every run checks access again.
 */
export async function offeredTo(registry: CommandRegistry, access: CommandAccess): Promise<AnyCommand[]> {
  const asked = new Map<string, Promise<boolean>>();
  const allowed = (c: AnyCommand): Promise<boolean> => {
    const key = `${c.requires}/${c.acts ?? ''}`;
    let answer = asked.get(key);
    if (!answer) {
      answer = Promise.all([c.requires === 'member' || access.can(c.requires), c.acts === undefined || access.actsOnSome(c.acts)]).then(
        (all) => all.every(Boolean),
      );
      asked.set(key, answer);
    }
    return answer;
  };
  const listed = registry.list().filter((c) => c.surfaces.ai && c.forPeople !== true);
  const may = await Promise.all(listed.map(allowed));
  return listed.filter((_, i) => may[i]);
}

export interface CommandAudit {
  record(entry: { readonly ctx: CommandContext; readonly command: string; readonly ok: boolean; readonly error?: string }): void;
}

/**
 * The one way to run a capability, whoever asks (UI, API, MCP, an agent): validate the input,
 * check the required capability (handlers check the records they touch), run, audit.
 */
export class CommandBus {
  constructor(
    private readonly registry: CommandRegistry,
    private readonly audit?: CommandAudit,
    /** Platform rules that can refuse a command before it runs, such as a feature staff turned off. */
    private readonly gate?: (ctx: CommandContext, name: string) => Promise<void>,
  ) {}

  async execute(ctx: CommandContext, name: string, rawInput: unknown): Promise<unknown> {
    const cmd = this.registry.get(name);
    if (!cmd) throw new DomainError('NOT_FOUND', `There is no command "${name}"`);
    try {
      await this.gate?.(ctx, name);
      if (cmd.requires !== 'member' && !(await ctx.access.can(cmd.requires))) {
        throw new DomainError('FORBIDDEN', `${cmd.title} needs the "${cmd.requires}" capability`, {
          command: name,
          capability: cmd.requires,
        });
      }
      const parsed = cmd.input.safeParse(rawInput);
      if (!parsed.success) {
        throw new DomainError(
          'VALIDATION_FAILED',
          `Invalid input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(input)'} ${i.message}`).join('; ')}`,
          { input: parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })) },
        );
      }
      // The schema just produced this value, so it is the handler's input type.
      const out = await cmd.handler(ctx, parsed.data as never);
      this.audit?.record({ ctx, command: name, ok: true });
      return out;
    } catch (e) {
      this.audit?.record({ ctx, command: name, ok: false, error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }
}
