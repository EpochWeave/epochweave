import { z } from 'zod';
import { connectorKeySchema } from '@ew/shared/contracts';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';

/** What the connector commands need (implemented by @ew/platform/connections). */
export interface ConnectorsPort {
  list(
    tenantId: string,
  ): Promise<readonly { source: string; definition: { key: string; name: string; summary: string; category: string } }[]>;
  get(tenantId: string, source: 'platform' | 'workspace', key: string, version?: string): Promise<unknown>;
  check(definition: unknown): { issues: readonly { path: string; message: string }[]; definition?: unknown };
  import(tenantId: string, source: { text: string } | { url: string }, select?: readonly string[]): Promise<unknown>;
  save(tenantId: string, definition: unknown, actor: CommandContext['actor'], version?: number): Promise<unknown>;
  remove(tenantId: string, key: string): Promise<void>;
  /** Whether this workspace may write its own connectors (the workspaceConnectors switch, ADR 0039). */
  customAllowed(tenantId: string): Promise<boolean>;
}

/**
 * Connectors (ADR 0038): descriptions of outside services. Everyone may see which exist; people who
 * manage connections write, import and remove the workspace's own.
 */
export function connectorCommands(deps: { connectors: ConnectorsPort }): AnyCommand[] {
  return [
    defineCommand({
      name: 'connectors.catalog',
      title: 'Connectors',
      description:
        'Services this workspace can connect to: platform connectors and the workspace’s own. With brief, only each one’s key, name, summary and category.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Connections > Add connection', ai: true },
      input: z.object({ brief: z.boolean().optional() }),
      handler: async (ctx, i) => {
        const list = await deps.connectors.list(ctx.tenantId);
        if (i.brief !== true) return list;
        return list.map((c) => ({
          source: c.source,
          key: c.definition.key,
          name: c.definition.name,
          summary: c.definition.summary,
          category: c.definition.category,
        }));
      },
    }),
    defineCommand({
      name: 'connectors.custom',
      title: 'Own connectors allowed',
      description: 'Whether this workspace may write and import its own connectors. Most connect published ones only.',
      requires: 'member',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Connectors', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ allowed: await deps.connectors.customAllowed(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'connectors.get',
      title: 'A connector',
      description:
        'One connector’s full definition: details, sign-in, permissions, actions and triggers. Give a version to read an older published one (what a workflow step was made with).',
      requires: 'member',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Connectors > Connector', ai: true },
      input: z.object({
        source: z.enum(['platform', 'workspace']),
        key: connectorKeySchema,
        version: z
          .string()
          .regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/)
          .optional(),
      }),
      handler: (ctx, i) => deps.connectors.get(ctx.tenantId, i.source, i.key, i.version),
    }),
    defineCommand({
      name: 'connectors.check',
      title: 'Check a connector',
      description: 'Check a connector definition without saving it: every problem with where it is.',
      requires: 'manageConnections',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Settings > Connectors > Definition', ai: true },
      input: z.object({ definition: z.unknown() }),
      handler: (_ctx, i) => Promise.resolve(deps.connectors.check(i.definition)),
    }),
    defineCommand({
      name: 'connectors.import',
      title: 'Import an API description',
      description:
        'Turn an OpenAPI 3 or Swagger 2 description (JSON or YAML text, or an https address) into a draft connector, with the operations found. Nothing is saved.',
      requires: 'manageConnections',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Settings > Connectors > Import', ai: true },
      input: z
        .object({
          text: z.string().min(1).max(5_000_000).optional(),
          url: z.url().optional(),
          select: z.array(z.string().max(60)).max(300).optional(),
        })
        .refine((i) => (i.text === undefined) !== (i.url === undefined), 'Give the text or an address'),
      handler: (ctx, i) => deps.connectors.import(ctx.tenantId, i.url !== undefined ? { url: i.url } : { text: i.text ?? '' }, i.select),
    }),
    defineCommand({
      name: 'connectors.save',
      title: 'Save a connector',
      description: 'Create or change one of the workspace’s own connectors (pass the version you read to change one).',
      requires: 'manageConnections',
      readOnly: false,
      ai: false,
      surfaces: { ui: 'Settings > Connectors > Save', ai: true },
      input: z.object({ definition: z.unknown(), version: z.number().int().min(1).optional() }),
      handler: (ctx, i) => deps.connectors.save(ctx.tenantId, i.definition, ctx.actor, i.version),
    }),
    defineCommand({
      name: 'connectors.remove',
      title: 'Remove a connector',
      description: 'Remove one of the workspace’s own connectors. Refused while a connection uses it.',
      requires: 'manageConnections',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Connectors > Remove', ai: true },
      input: z.object({ key: connectorKeySchema }),
      handler: async (ctx, i) => {
        await deps.connectors.remove(ctx.tenantId, i.key);
        return { removed: true };
      },
    }),
  ];
}
