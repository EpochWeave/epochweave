import { z } from 'zod';
import { aiSettingsSchema, type AiSettings } from '@ew/platform/ai-gateway';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';

/** AI settings and usage (implemented by @ew/platform/ai-gateway). */
export interface AiSettingsPort {
  settings(tenantId: string): Promise<AiSettings | undefined>;
  configure(tenantId: string, settings: AiSettings, actor: CommandContext['actor']): Promise<void>;
  clear(tenantId: string): Promise<void>;
  month(tenantId: string): Promise<unknown>;
  /** The kind of a connection, or undefined when it does not exist. */
  connectionKind(tenantId: string, key: string): Promise<string | undefined>;
  /** Whether calls can be made (settings exist, or a model is wired in directly). */
  configured(tenantId: string): Promise<boolean>;
}

/**
 * The workspace's AI provider, model and budget. The key lives in a connection, so choosing a
 * provider needs the same capability as managing connections.
 */
export function aiCommands(deps: { ai: AiSettingsPort }): AnyCommand[] {
  return [
    defineCommand({
      name: 'ai.status',
      title: 'Is AI available',
      description: 'Whether this workspace has AI set up, so assistants can be offered.',
      requires: 'member',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Builder > Build with AI', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ configured: await deps.ai.configured(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'ai.settings',
      title: 'AI settings',
      description: 'The provider, model, connection and monthly token budget, and this month’s usage.',
      requires: 'manageConnections',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > AI', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ settings: (await deps.ai.settings(ctx.tenantId)) ?? null, usage: await deps.ai.month(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'ai.configure',
      title: 'Set up AI',
      description: 'Choose the AI provider and model, the connection that holds the key, and an optional monthly token budget.',
      requires: 'manageConnections',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > AI', ai: true },
      input: z.object({ settings: aiSettingsSchema }),
      handler: async (ctx, i) => {
        const kind = await deps.ai.connectionKind(ctx.tenantId, i.settings.connection);
        if (kind === undefined)
          throw new DomainError('NOT_FOUND', `No connection "${i.settings.connection}". Add the provider as a web API connection first.`);
        if (kind !== 'http') throw new DomainError('VALIDATION_FAILED', `"${i.settings.connection}" is not a web API connection`);
        await deps.ai.configure(ctx.tenantId, i.settings, ctx.actor);
        return { settings: i.settings };
      },
    }),
    defineCommand({
      name: 'ai.clear',
      title: 'Turn AI off',
      description: 'Remove the AI settings; nothing in the workspace calls a model afterwards.',
      requires: 'manageConnections',
      readOnly: false,
      ai: false,
      destructive: true,
      forPeople: true,
      surfaces: { ui: 'Settings > AI', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        await deps.ai.clear(ctx.tenantId);
        return { cleared: true };
      },
    }),
  ];
}
