import { z } from 'zod';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';

/** What the connection commands need (implemented by @ew/platform/connections). */
export interface ConnectionsPort {
  list(tenantId: string): Promise<unknown[]>;
  define(tenantId: string, input: unknown, actor: CommandContext['actor'], expectedVersion?: number): Promise<unknown>;
  remove(tenantId: string, key: string): Promise<void>;
  test(tenantId: string, key: string): Promise<{ ok: boolean; detail: string }>;
  /** Connector connections (ADR 0038); without them the connector commands are refused. */
  readonly connectors?: {
    startSignIn(tenantId: string, key: string, actor: CommandContext['actor']): Promise<{ url: string }>;
    finishSignIn(tenantId: string, state: string, code: string, actor: CommandContext['actor']): Promise<{ connection: string }>;
    signOut(tenantId: string, key: string): Promise<void>;
    pin(tenantId: string, key: string): Promise<{ connector: string; version: string }>;
    abilities(tenantId: string, connection?: string): Promise<unknown[]>;
    run(tenantId: string, key: string, action: string, input: unknown, opts: { readOnly?: boolean }): Promise<unknown>;
    describe(tenantId: string, key: string, action: string, input: unknown): Promise<{ title: string; destructive: boolean; kind: string }>;
  };
}

/**
 * Connections to outside systems (web APIs, SMTP). Secrets go in and never come out; only people
 * whose role allows managing connections see or change them.
 */
export function connectionCommands(deps: { connections: ConnectionsPort }): AnyCommand[] {
  const key = z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/);
  const connectors = (): NonNullable<ConnectionsPort['connectors']> => {
    const c = deps.connections.connectors;
    if (!c) throw new DomainError('NOT_CONFIGURED', 'Connectors are not set up on this server');
    return c;
  };
  const actionInput = z.object({
    connection: key,
    action: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/),
    input: z.record(z.string(), z.unknown()).default({}),
  });
  return [
    defineCommand({
      name: 'connections.list',
      title: 'Connections',
      description:
        'Web API, email and connector connections of this workspace: settings, which secrets are set and when someone signed in (never secret values or tokens).',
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
      forPeople: true,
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
      destructive: true,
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
      description: 'Check that a connection answers: its connector’s test, a request to its base URL, or an SMTP handshake.',
      requires: 'manageConnections',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Settings > Connections > Test', ai: true },
      input: z.object({ key }),
      handler: (ctx, i) => deps.connections.test(ctx.tenantId, i.key),
    }),
    defineCommand({
      name: 'connections.startSignIn',
      title: 'Sign in to a service',
      description: 'Start signing a connection in to its service (OAuth): the address to send the person to.',
      requires: 'manageConnections',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Connections > Sign in', ai: true },
      input: z.object({ key }),
      handler: (ctx, i) => connectors().startSignIn(ctx.tenantId, i.key, ctx.actor),
    }),
    defineCommand({
      name: 'connections.finishSignIn',
      title: 'Finish signing in',
      description: 'Finish a sign-in the same person started: the service sent them back with a code.',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Back from a service’s sign-in page', ai: true },
      input: z.object({ state: z.string().min(10).max(200), code: z.string().min(1).max(4000) }),
      handler: (ctx, i) => connectors().finishSignIn(ctx.tenantId, i.state, i.code, ctx.actor),
    }),
    defineCommand({
      name: 'connections.signOut',
      title: 'Sign out of a service',
      description: 'Forget a connection’s sign-in tokens. Workflows that use it fail until someone signs in again.',
      requires: 'manageConnections',
      readOnly: false,
      ai: false,
      destructive: true,
      forPeople: true,
      surfaces: { ui: 'Settings > Connections > Sign out', ai: true },
      input: z.object({ key }),
      handler: async (ctx, i) => {
        await connectors().signOut(ctx.tenantId, i.key);
        return { signedOut: true };
      },
    }),
    defineCommand({
      name: 'connections.pin',
      title: 'The connector version a new step uses',
      description:
        'The connector and newest version behind a connection: what a new workflow step or trigger records, so it keeps working the same when newer versions come out.',
      requires: 'member',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Automations > Workflow editor > Add step', ai: true },
      input: z.object({ key }),
      handler: (ctx, i) => connectors().pin(ctx.tenantId, i.key),
    }),
    defineCommand({
      name: 'connections.actions',
      title: 'What connections can do',
      description:
        'For each connector connection (or one), the actions and triggers its permissions allow, with their inputs and outputs. Read this before running an action.',
      requires: 'useConnections',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Workflow editor > Use a connection', ai: true },
      input: z.object({ connection: key.optional() }),
      handler: (ctx, i) => connectors().abilities(ctx.tenantId, i.connection),
    }),
    defineCommand({
      name: 'connections.read',
      title: 'Look something up in a service',
      description: 'Run a read action of a connection (one that only looks), with its input. Returns ok, status and the result.',
      requires: 'useConnections',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Connectors > Try', ai: true },
      input: actionInput,
      handler: (ctx, i) => connectors().run(ctx.tenantId, i.connection, i.action, i.input, { readOnly: true }),
    }),
    defineCommand({
      name: 'connections.act',
      title: 'Do something in a service',
      description:
        'Run an action of a connection that sends or changes something (post a message, create a task, ask for a payment). The assistant only proposes it; it runs when the person confirms.',
      requires: 'useConnections',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Settings > Connectors > Try', ai: true },
      input: actionInput,
      preview: async (ctx, i) => {
        const d = await connectors().describe(ctx.tenantId, i.connection, i.action, i.input);
        return { title: d.title, destructive: d.destructive };
      },
      handler: (ctx, i) => connectors().run(ctx.tenantId, i.connection, i.action, i.input, {}),
    }),
  ];
}
