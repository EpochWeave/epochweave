import { DomainError } from '@ew/shared/utils';
import type { AiProvider } from '../domain/settings';
import type { ModelAnswer, ProviderCall } from '../domain/request';

/** An HTTP request to send through the workspace's connection. */
export interface ProviderHttp {
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Record<string, unknown>;
}

/** How a request is sent, apart from what it asks. */
export interface SendOptions {
  /** The answer comes in pieces, as server-sent events. */
  readonly stream?: boolean;
  /** For servers that only know the older name of the answer's limit. */
  readonly olderLimit?: boolean;
}

export interface Provider {
  request(c: ProviderCall, how?: SendOptions): ProviderHttp;
  answer(body: unknown): ModelAnswer;
  /** Puts a streamed answer together: takes each event and returns the JSON text it adds; `body` is then as if it had come whole. */
  collect(): { add(event: unknown): string; body(): unknown };
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

interface AnthropicBlock {
  type?: string;
  input?: unknown;
  text?: unknown;
}
interface AnthropicBody {
  content?: AnthropicBlock[];
  stop_reason?: unknown;
  usage?: Record<string, unknown>;
}

/**
 * Anthropic Messages API: the answer is asked for as a call of one tool whose input schema is the
 * answer's schema. The tool is offered, not forced (tool_choice "auto"): some models and platforms
 * refuse forced tool use. A model that answers in text instead is read as JSON; a wrong shape goes
 * back to the model through the gateway's retries.
 */
const anthropic: Provider = {
  request(c, how = {}) {
    return {
      path: 'v1/messages',
      headers: { 'anthropic-version': '2023-06-01' },
      body: {
        model: c.model,
        max_tokens: c.maxTokens,
        // The instructions and the answer's shape are the same from call to call: read again from the provider's
        // cache, they cost a tenth.
        system: [
          {
            type: 'text',
            text: `${c.system}\n\nGive your answer only by calling the ${c.schemaName} tool, once, with the whole answer as its input.`,
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: c.messages.map((m) => ({ role: m.role, content: m.content })),
        tools: [{ name: c.schemaName, description: 'Give your answer by calling this tool.', input_schema: c.jsonSchema }],
        tool_choice: { type: 'auto' },
        ...(how.stream ? { stream: true } : {}),
      },
    };
  },
  answer(body) {
    const b = body as AnthropicBody;
    const u = b.usage ?? {};
    const usage = {
      inputTokens: num(u['input_tokens']) + num(u['cache_read_input_tokens']) + num(u['cache_creation_input_tokens']),
      outputTokens: num(u['output_tokens']),
    };
    const cutOff = b.stop_reason === 'max_tokens' ? { cutOff: true } : {};
    const tool = b.content?.find((x) => x.type === 'tool_use');
    if (tool) return { json: tool.input, usage, ...cutOff };
    const text = (b.content ?? [])
      .filter((x) => x.type === 'text' && typeof x.text === 'string')
      .map((x) => x.text as string)
      .join('\n');
    return { json: jsonIn(text), usage, ...cutOff };
  },
  collect() {
    const blocks: { type: string; text: string }[] = [];
    let usage: Record<string, unknown> = {};
    let stop: unknown;
    return {
      add(event) {
        const e = event as {
          type?: string;
          index?: number;
          message?: { usage?: Record<string, unknown> };
          content_block?: { type?: string };
          delta?: { partial_json?: unknown; text?: unknown; stop_reason?: unknown };
          usage?: Record<string, unknown>;
        };
        usage = { ...usage, ...e.message?.usage, ...e.usage };
        if (e.type === 'content_block_start') blocks[e.index ?? 0] = { type: e.content_block?.type ?? '', text: '' };
        if (e.type === 'message_delta') stop = e.delta?.stop_reason ?? stop;
        const block = blocks[e.index ?? 0];
        const more = e.delta?.partial_json ?? e.delta?.text;
        if (e.type !== 'content_block_delta' || !block || typeof more !== 'string') return '';
        block.text += more;
        return block.type === 'tool_use' ? more : '';
      },
      body: (): AnthropicBody => ({
        content: blocks.filter(Boolean).map((x) => (x.type === 'tool_use' ? { type: x.type, input: jsonIn(x.text) } : x)),
        stop_reason: stop,
        usage,
      }),
    };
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

interface OpenAiBody {
  choices?: { message?: { content?: unknown }; delta?: { content?: unknown }; finish_reason?: unknown }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } | null;
}

/** OpenAI-compatible chat completions with a JSON Schema response format. */
const openai: Provider = {
  request(c, how = {}) {
    return {
      path: 'chat/completions',
      headers: {},
      body: {
        model: c.model,
        // Its reasoning models refuse the older name; some compatible servers know no other (see the gateway).
        [how.olderLimit ? 'max_tokens' : 'max_completion_tokens']: c.maxTokens,
        messages: [{ role: 'system', content: c.system }, ...c.messages.map((m) => ({ role: m.role, content: m.content }))],
        response_format: { type: 'json_schema', json_schema: { name: c.schemaName, schema: c.jsonSchema, strict: false } },
        ...(how.stream ? { stream: true, stream_options: { include_usage: true } } : {}),
      },
    };
  },
  answer(body) {
    const b = body as OpenAiBody;
    const [choice] = b.choices ?? [];
    const content = choice?.message?.content;
    return {
      // Some servers wrap JSON in a code fence despite the response format.
      json: typeof content === 'string' ? jsonIn(content) : undefined,
      usage: { inputTokens: num(b.usage?.prompt_tokens), outputTokens: num(b.usage?.completion_tokens) },
      ...(choice?.finish_reason === 'length' ? { cutOff: true } : {}),
    };
  },
  collect() {
    let content = '';
    let finish: unknown;
    let usage: OpenAiBody['usage'];
    return {
      add(event) {
        const e = event as OpenAiBody;
        const [choice] = e.choices ?? [];
        usage = e.usage ?? usage;
        finish = choice?.finish_reason ?? finish;
        const more = choice?.delta?.content;
        if (typeof more !== 'string') return '';
        content += more;
        return more;
      },
      body: (): OpenAiBody => ({ choices: [{ message: { content }, finish_reason: finish }], usage }),
    };
  },
};

export const PROVIDERS: Readonly<Record<AiProvider, Provider>> = { anthropic, openai };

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
