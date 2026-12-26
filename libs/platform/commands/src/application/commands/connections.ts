import { z } from 'zod';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';

/** What the connection commands need (implemented by @ew/platform/connections). */
export interface ConnectionsPort {
  list(tenantId: string): Promise<unknown[]>;
  define(tenantId: string, input: unknown, actor: CommandContext['actor'], expectedVersion?: number): Promise<unknown>;
  remove(tenantId: string, key: string): Promise<void>;
  test(tenantId: string, key: string): Promise<{ ok: boolean; detail: string }>;
}

/**
 * Connections to outside systems (web APIs, SMTP). Secrets go in and never come out; only people
 * whose role allows managing connections see or change them.
 */
export function connectionCommands(deps: { connections: ConnectionsPort }): AnyCommand[] {
  const key = z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/);
  return [
    defineCommand({
      name: 'connections.list',
      title: 'Connections',
      description: 'Web API and email connections of this workspace: settings and which secrets are set (never their values).',
      requires: 'manageConnections',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Connections', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.connections.list(ctx.tenantId),
    }),
    defineCommand({
      name: 'connections.define',
      title: 'Set up a connection',
      description:
        'Create or change a web API (base URL, authentication) or SMTP connection. Secrets given replace stored ones; others stay.',
      requires: 'manageConnections',
      readOnly: false,
      ai: false,
      surfaces: { ui: 'Settings > Connections > Edit', ai: true },
      input: z.object({ connection: z.record(z.string(), z.unknown()), version: z.number().int().min(1).optional() }),
      handler: (ctx, i) => deps.connections.define(ctx.tenantId, i.connection, ctx.actor, i.version),
    }),
    defineCommand({
      name: 'connections.remove',
      title: 'Remove a connection',
      description: 'Remove a connection and its secrets. Workflows that use it fail until it is set up again.',
      requires: 'manageConnections',
      readOnly: false,
      ai: false,
      surfaces: { ui: 'Settings > Connections > Remove', ai: true },
      input: z.object({ key }),
      handler: async (ctx, i) => {
        await deps.connections.remove(ctx.tenantId, i.key);
        return { removed: true };
      },
    }),
    defineCommand({
      name: 'connections.test',
      title: 'Test a connection',
      description: 'Check that a connection answers: a request to its base URL, or an SMTP handshake.',
      requires: 'manageConnections',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Settings > Connections > Test', ai: true },
      input: z.object({ key }),
      handler: (ctx, i) => deps.connections.test(ctx.tenantId, i.key),
    }),
  ];
}
