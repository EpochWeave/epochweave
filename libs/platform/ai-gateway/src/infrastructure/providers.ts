import { DomainError } from '@ew/shared/utils';
import type { AiProvider } from '../domain/settings';
import type { ModelAnswer, ProviderCall } from '../domain/request';

/** An HTTP request to send through the workspace's connection. */
export interface ProviderHttp {
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Record<string, unknown>;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * Anthropic Messages API: the answer is requested as a forced call of one tool whose input schema
 * is the answer's schema.
 */
const anthropic = {
  request(c: ProviderCall): ProviderHttp {
    return {
      path: 'v1/messages',
      headers: { 'anthropic-version': '2023-06-01' },
      body: {
        model: c.model,
        max_tokens: c.maxTokens,
        system: c.system,
        messages: c.messages.map((m) => ({ role: m.role, content: m.content })),
        tools: [{ name: c.schemaName, description: 'Give your answer by calling this tool.', input_schema: c.jsonSchema }],
        tool_choice: { type: 'tool', name: c.schemaName },
      },
    };
  },
  answer(body: unknown): ModelAnswer {
    const b = body as { content?: { type?: string; input?: unknown }[]; usage?: { input_tokens?: unknown; output_tokens?: unknown } };
    const tool = b.content?.find((x) => x.type === 'tool_use');
    if (!tool) throw new DomainError('UPSTREAM_FAILED', 'The model gave no structured answer');
    return { json: tool.input, usage: { inputTokens: num(b.usage?.input_tokens), outputTokens: num(b.usage?.output_tokens) } };
  },
};

/** OpenAI-compatible chat completions with a JSON Schema response format. */
const openai = {
  request(c: ProviderCall): ProviderHttp {
    return {
      path: 'chat/completions',
      headers: {},
      body: {
        model: c.model,
        max_tokens: c.maxTokens,
        messages: [{ role: 'system', content: c.system }, ...c.messages.map((m) => ({ role: m.role, content: m.content }))],
        response_format: { type: 'json_schema', json_schema: { name: c.schemaName, schema: c.jsonSchema, strict: false } },
      },
    };
  },
  answer(body: unknown): ModelAnswer {
    const b = body as { choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } };
    const content = b.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new DomainError('UPSTREAM_FAILED', 'The model gave no answer');
    let json: unknown;
    try {
      // Some servers wrap JSON in a code fence despite the response format.
      json = JSON.parse(content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
    } catch {
      throw new DomainError('UPSTREAM_FAILED', 'The model answered with something that is not JSON');
    }
    return { json, usage: { inputTokens: num(b.usage?.prompt_tokens), outputTokens: num(b.usage?.completion_tokens) } };
  },
};

export const PROVIDERS: Readonly<Record<AiProvider, { request(c: ProviderCall): ProviderHttp; answer(body: unknown): ModelAnswer }>> = {
  anthropic,
  openai,
};

/** A provider's error body as a message people can act on, without echoing anything secret. */
export function providerError(status: number, body: unknown): DomainError {
  const b = body as { error?: { message?: unknown } | string } | undefined;
  const raw = typeof b?.error === 'string' ? b.error : typeof b?.error?.message === 'string' ? b.error.message : '';
  const message = raw.slice(0, 300);
  if (status === 401 || status === 403)
    return new DomainError('NOT_CONFIGURED', `The AI provider refused the key${message ? `: ${message}` : ''}`);
  if (status === 429) return new DomainError('RATE_LIMITED', `The AI provider is limiting requests${message ? `: ${message}` : ''}`);
  return new DomainError('UPSTREAM_FAILED', `The AI provider answered ${String(status)}${message ? `: ${message}` : ''}`);
}
