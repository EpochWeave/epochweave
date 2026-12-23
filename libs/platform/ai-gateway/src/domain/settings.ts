import { z } from 'zod';

/** Providers the gateway speaks to. `openai` covers any OpenAI-compatible API (also local servers). */
export const AI_PROVIDERS = ['anthropic', 'openai'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** A workspace's AI settings. The key lives in the named connection, never here. */
export const aiSettingsSchema = z
  .object({
    provider: z.enum(AI_PROVIDERS),
    model: z.string().trim().min(1).max(120),
    /** Connection (kind http) with the provider's base URL and key. */
    connection: z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/),
    /** Stop calls once this many tokens were used this calendar month (UTC). */
    monthlyTokenLimit: z.number().int().min(1000).max(10_000_000_000).optional(),
  })
  .strict();
export type AiSettings = z.infer<typeof aiSettingsSchema>;
