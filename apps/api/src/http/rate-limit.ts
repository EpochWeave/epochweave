import type { CommandContext, CommandRegistry } from '@ew/platform/commands';
import { refuseIfLimited, type RateLimitState, type RateLimitStore } from '@ew/platform/tenancy';

/** Limits a kind of request per key (sign-in attempts, resets, webhook failures) on the shared store. */
export class RateLimiter {
  constructor(
    private readonly store: RateLimitStore,
    private readonly limit: number,
    private readonly windowMs = 60_000,
  ) {}

  async hit(key: string): Promise<RateLimitState> {
    return refuseIfLimited(
      await this.store.hit(`auth:${key}`, this.limit, this.windowMs),
      'Too many attempts; wait a minute and try again',
    );
  }
}

export interface CommandLimitSettings {
  /** Reads per minute, per person or agent, in one workspace. */
  readonly reads: number;
  /** Writes per minute, per person or agent, in one workspace. */
  readonly writes: number;
  /** Commands per minute in one workspace, everyone together. */
  readonly workspace: number;
}

/**
 * Limits on commands, whichever way they arrive (REST, GraphQL, MCP), ADR 0028: per person or agent
 * and per workspace, so one loop cannot slow everyone else. The platform's own work (system and
 * module actors) is not limited.
 */
export class CommandLimits {
  constructor(
    private readonly store: RateLimitStore,
    private readonly registry: CommandRegistry,
    private readonly settings: CommandLimitSettings,
  ) {}

  /** Count one command; refuse with 429 when over. Returns the tightest state, for headers. */
  async check(ctx: CommandContext, command: string): Promise<RateLimitState | undefined> {
    const a = ctx.actor;
    if (a.type === 'system' || a.type === 'module') return undefined;
    const who = a.type === 'agent' ? `agent:${a.id}` : `user:${a.id}`;
    const write = this.registry.get(command)?.readOnly !== true;
    const own = refuseIfLimited(
      await this.store.hit(`cmd:${write ? 'w' : 'r'}:${ctx.tenantId}:${who}`, write ? this.settings.writes : this.settings.reads, 60_000),
      write ? 'Too many changes in a minute; wait a moment and try again' : 'Too many requests in a minute; wait a moment and try again',
    );
    const all = refuseIfLimited(
      await this.store.hit(`ws:${ctx.tenantId}`, this.settings.workspace, 60_000),
      'This workspace is making too many requests; wait a moment and try again',
    );
    return all.remaining < own.remaining ? all : own;
  }
}
