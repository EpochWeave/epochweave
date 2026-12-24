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
 * Anthropic Messages API: the answer is asked for as a call of one tool whose input schema is the
 * answer's schema. The tool is offered, not forced (tool_choice "auto"): some models and platforms
 * refuse forced tool use. A model that answers in text instead is read as JSON; a wrong shape goes
 * back to the model through the gateway's retries.
 */
const anthropic = {
  request(c: ProviderCall): ProviderHttp {
    return {
      path: 'v1/messages',
      headers: { 'anthropic-version': '2023-06-01' },
      body: {
        model: c.model,
        max_tokens: c.maxTokens,
        system: `${c.system}\n\nGive your answer only by calling the ${c.schemaName} tool, once, with the whole answer as its input.`,
        messages: c.messages.map((m) => ({ role: m.role, content: m.content })),
        tools: [{ name: c.schemaName, description: 'Give your answer by calling this tool.', input_schema: c.jsonSchema }],
        tool_choice: { type: 'auto' },
      },
    };
  },
  answer(body: unknown): ModelAnswer {
    const b = body as {
      content?: { type?: string; input?: unknown; text?: unknown }[];
      usage?: { input_tokens?: unknown; output_tokens?: unknown };
    };
    const usage = { inputTokens: num(b.usage?.input_tokens), outputTokens: num(b.usage?.output_tokens) };
    const tool = b.content?.find((x) => x.type === 'tool_use');
    if (tool) return { json: tool.input, usage };
    const text = (b.content ?? [])
      .filter((x) => x.type === 'text' && typeof x.text === 'string')
      .map((x) => x.text as string)
      .join('\n');
    const json = jsonIn(text);
    if (json === undefined) throw new DomainError('UPSTREAM_FAILED', 'The model gave no structured answer');
    return { json, usage };
  },
};

/** The JSON object in a text answer: the whole text, a fenced block, or the outermost braces. */
function jsonIn(text: string): unknown {
  const tries = [text, /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] ?? '', text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  for (const t of tries) {
    if (t.trim() === '') continue;
    try {
      return JSON.parse(t) as unknown;
    } catch {
      // try the next form
    }
  }
  return undefined;
}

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
  const b = body as { error?: { message?: unknown } | string; message?: unknown } | undefined;
  const raw =
    typeof b?.error === 'string'
      ? b.error
      : typeof b?.error?.message === 'string'
        ? b.error.message
        : typeof b?.message === 'string'
          ? b.message
          : '';
  const message = raw.slice(0, 300);
  // 401: the key itself. 403: a known key that may not do this (a model outside the plan, say).
  if (status === 401) return new DomainError('NOT_CONFIGURED', `The AI provider refused the key${message ? `: ${message}` : ''}`);
  if (status === 403) return new DomainError('NOT_CONFIGURED', `The AI provider refused this request${message ? `: ${message}` : ''}`);
  if (status === 429) return new DomainError('RATE_LIMITED', `The AI provider is limiting requests${message ? `: ${message}` : ''}`);
  return new DomainError('UPSTREAM_FAILED', `The AI provider answered ${String(status)}${message ? `: ${message}` : ''}`);
}
