import { DomainError } from '@ew/shared/utils';
import { effectivePermissions, type AnyCommand, type CommandContext } from '../domain/command';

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

/** Every command needs a UI path and an AI/MCP exposure: no AI-only and no UI-only features. */
export function parityIssues(registry: CommandRegistry): string[] {
  const out: string[] = [];
  for (const c of registry.list()) {
    if (c.surfaces.ui.trim() === '') out.push(`${c.name} has no UI path`);
    if (!c.surfaces.ai) out.push(`${c.name} is not available to AI agents and MCP`);
  }
  return out;
}

export interface CommandAudit {
  record(entry: { readonly ctx: CommandContext; readonly command: string; readonly ok: boolean; readonly error?: string }): void;
}

/**
 * The one way to run a capability, whoever asks (UI, API, MCP, an agent): validate the input,
 * check the effective permissions, run, audit.
 */
export class CommandBus {
  constructor(
    private readonly registry: CommandRegistry,
    private readonly audit?: CommandAudit,
  ) {}

  async execute(ctx: CommandContext, name: string, rawInput: unknown): Promise<unknown> {
    const cmd = this.registry.get(name);
    if (!cmd) throw new DomainError('NOT_FOUND', `There is no command "${name}"`);
    try {
      if (!effectivePermissions(ctx).includes(cmd.permission)) {
        throw new DomainError('FORBIDDEN', `${cmd.title} needs the "${cmd.permission}" permission`, { command: name });
      }
      const parsed = cmd.input.safeParse(rawInput);
      if (!parsed.success) {
        throw new DomainError(
          'VALIDATION_FAILED',
          `Invalid input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(input)'} ${i.message}`).join('; ')}`,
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
