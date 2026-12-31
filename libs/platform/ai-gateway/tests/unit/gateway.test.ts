import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Actor } from '@ew/shared/contracts';
import { AiGateway, PROVIDERS, providerError, scriptedModel, type AiSettings, type GatewayStore, type Usage } from '../../src';
import { waitFor } from '../../src/application/gateway';

const T = '00000000-0000-7000-8000-000000000001';
const actor: Actor = { type: 'user', id: '00000000-0000-7000-8000-00000000000a' };
const answer = z.object({ name: z.string().min(1), count: z.number().int() });
const request = {
  purpose: 'test',
  system: 'Be brief.',
  messages: [{ role: 'user' as const, content: 'Count.' }],
  schema: answer,
  schemaName: 'answer',
};

function store(settings?: AiSettings, used = 0): GatewayStore & { log: { purpose: string; usage: Usage }[] } {
  const log: { purpose: string; usage: Usage }[] = [];
  return {
    log,
    settings: () => Promise.resolve(settings),
    record: (_t, e) => {
      log.push({ purpose: e.purpose, usage: e.usage });
      return Promise.resolve();
    },
    month: () => Promise.resolve({ inputTokens: used, outputTokens: 0 }),
  };
}
const neverHttp = (): Promise<never> => Promise.reject(new Error('no http in this test'));
async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'none';
  } catch (e) {
    return (e as { code?: string }).code ?? 'unknown';
  }
}

describe('AI gateway', () => {
  it('asks again with the reasons when an answer has the wrong shape, and records every call', async () => {
    const model = scriptedModel([{ json: { name: '', count: 1.5 } }, { json: { name: 'Leases', count: 3 } }]);
    const s = store();
    const why: string[] = [];
    const onRefused = (purpose: string, reasons: readonly string[]) => why.push(`${purpose}: ${reasons.length.toString()}`);
    const r = await new AiGateway({ store: s, http: neverHttp, direct: model, onRefused }).generate(T, actor, request);
    expect(why).toEqual(['test: 2']);
    expect(r.value).toEqual({ name: 'Leases', count: 3 });
    expect(s.log).toHaveLength(2);
    expect(r.usage).toEqual({ inputTokens: 200, outputTokens: 100 });
    const retry = model.calls[1]?.messages.at(-1)?.content ?? '';
    expect(retry).toContain('name');
    expect(retry).toContain('count');
    expect(model.calls[0]?.jsonSchema).toMatchObject({ type: 'object', required: ['name', 'count'] });
  });

  it('gives up after three wrong answers', async () => {
    const wrong = { json: { nope: true } };
    const g = new AiGateway({ store: store(), http: neverHttp, direct: scriptedModel([wrong, wrong, wrong]) });
    expect(await code(g.generate(T, actor, request))).toBe('UPSTREAM_FAILED');
  });

  it('says when AI is not set up, and stops at the monthly budget', async () => {
    expect(await code(new AiGateway({ store: store(), http: neverHttp }).generate(T, actor, request))).toBe('NOT_CONFIGURED');
    const settings: AiSettings = { provider: 'anthropic', model: 'm', connection: 'claude', monthlyTokenLimit: 1000 };
    expect(await code(new AiGateway({ store: store(settings, 1000), http: neverHttp }).generate(T, actor, request))).toBe('RATE_LIMITED');
  });

  it('calls Anthropic through the connection with the answer tool offered, and maps refusals with their reason', async () => {
    const sent: { connection: string; path: string; body: unknown; headers: Record<string, string> }[] = [];
    const settings: AiSettings = { provider: 'anthropic', model: 'claude-test', connection: 'claude' };
    const ok = new AiGateway({
      store: store(settings),
      http: (_t, connection, call) => {
        sent.push({ connection, path: call.path, body: call.body, headers: call.headers });
        return Promise.resolve({
          status: 200,
          ok: true,
          body: { content: [{ type: 'tool_use', input: { name: 'x', count: 1 } }], usage: { input_tokens: 7, output_tokens: 3 } },
        });
      },
    });
    expect((await ok.generate(T, actor, request)).usage).toEqual({ inputTokens: 7, outputTokens: 3 });
    expect(sent[0]).toMatchObject({ connection: 'claude', path: 'v1/messages', headers: { 'anthropic-version': '2023-06-01' } });
    expect(sent[0]?.body).toMatchObject({ model: 'claude-test', tool_choice: { type: 'auto' }, tools: [{ name: 'answer' }] });
    // The instructions come first and are marked to be kept by the provider between calls.
    const [system] = (sent[0]?.body as { system: { text: string; cache_control: unknown }[] }).system;
    expect(system?.text).toMatch(/^Be brief\.\n\nGive your answer only by calling the answer tool/);
    expect(system?.cache_control).toEqual({ type: 'ephemeral' });
    const refused = new AiGateway({
      store: store(settings),
      http: () => Promise.resolve({ status: 401, ok: false, body: { error: { message: 'invalid x-api-key' } } }),
    });
    expect(await code(refused.generate(T, actor, request))).toBe('NOT_CONFIGURED');
    // Mistral and others put the reason at the top level; a 403 is not a wrong key.
    expect(providerError(403, { object: 'error', message: 'This model is not available in your subscription tier' }).message).toBe(
      'The AI provider refused this request: This model is not available in your subscription tier',
    );
    expect(providerError(401, { error: { message: 'invalid x-api-key' } }).message).toBe(
      'The AI provider refused the key: invalid x-api-key',
    );
  });

  it('reads an Anthropic answer given as JSON text instead of a tool call', () => {
    const usage = { input_tokens: 4, output_tokens: 2 };
    expect(PROVIDERS.anthropic.answer({ content: [{ type: 'text', text: '{"name":"x","count":1}' }], usage }).json).toEqual({
      name: 'x',
      count: 1,
    });
    expect(
      PROVIDERS.anthropic.answer({ content: [{ type: 'text', text: 'Here it is:\n```json\n{"name":"y","count":2}\n```' }], usage }).json,
    ).toEqual({ name: 'y', count: 2 });
    // An answer without JSON still cost its tokens.
    expect(PROVIDERS.anthropic.answer({ content: [{ type: 'text', text: 'I cannot help.' }], usage })).toEqual({
      json: undefined,
      usage: { inputTokens: 4, outputTokens: 2 },
    });
  });

  it('reads OpenAI-compatible answers, also when wrapped in a code fence', () => {
    const a = PROVIDERS.openai.answer({
      choices: [{ message: { content: '```json\n{"name":"x","count":2}\n```' } }],
      usage: { prompt_tokens: 5, completion_tokens: 2 },
    });
    expect(a).toEqual({ json: { name: 'x', count: 2 }, usage: { inputTokens: 5, outputTokens: 2 } });
    const req = PROVIDERS.openai.request({ model: 'm', system: 's', messages: [], schemaName: 'answer', jsonSchema: {}, maxTokens: 10 });
    expect(req.path).toBe('chat/completions');
    expect(req.body).toMatchObject({ messages: [{ role: 'system', content: 's' }], response_format: { type: 'json_schema' } });
  });

  it('asks a busy provider again, as long as it says to wait, and gives up after a few tries', async () => {
    const settings: AiSettings = { provider: 'anthropic', model: 'claude-test', connection: 'claude' };
    const answer = { content: [{ type: 'tool_use', input: { name: 'x', count: 1 } }], usage: { input_tokens: 1, output_tokens: 1 } };
    const replies = [
      { status: 429, ok: false, body: { error: { message: 'slow down' } }, headers: { 'retry-after': '3' } },
      { status: 529, ok: false, body: { error: { message: 'overloaded' } } },
      { status: 200, ok: true, body: answer },
    ];
    const waits: number[] = [];
    const busy = new AiGateway({
      store: store(settings),
      http: () => Promise.resolve(replies.shift() ?? { status: 500, ok: false, body: {} }),
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });
    expect((await busy.generate(T, actor, request)).value).toEqual({ name: 'x', count: 1 });
    expect(waits).toEqual([3_000, 4_000]);

    const always = new AiGateway({
      store: store(settings),
      http: () => Promise.resolve({ status: 429, ok: false, body: { message: 'Rate limit exceeded' } }),
      sleep: () => Promise.resolve(),
    });
    expect(await code(always.generate(T, actor, request))).toBe('RATE_LIMITED');
  });

  it('says that there was no structured answer after asking three times', async () => {
    const words = { json: undefined };
    const s = store();
    const g = new AiGateway({ store: s, http: neverHttp, direct: scriptedModel([words, words, words]) });
    await expect(g.generate(T, actor, request)).rejects.toThrow('no structured answer');
    expect(s.log).toHaveLength(3);
  });

  it('gives an answer that was cut off twice the room, and stops when it does not fit at all', async () => {
    const model = scriptedModel([{ json: { name: 'x' }, cutOff: true }, { json: { name: 'x', count: 1 } }]);
    const r = await new AiGateway({ store: store(), http: neverHttp, direct: model }).generate(T, actor, { ...request, maxTokens: 500 });
    expect(r.value).toEqual({ name: 'x', count: 1 });
    expect(model.calls.map((c) => c.maxTokens)).toEqual([500, 1000]);
    expect(model.calls[1]?.messages).toHaveLength(1);

    const s = store();
    const long = new AiGateway({ store: s, http: neverHttp, direct: scriptedModel([{ json: undefined, cutOff: true }]) });
    await expect(long.generate(T, actor, { ...request, maxTokens: 64_000 })).rejects.toThrow('too long');
    expect(s.log).toHaveLength(1);
  });

  it('notices a cut-off answer from either provider', () => {
    expect(PROVIDERS.anthropic.answer({ content: [{ type: 'tool_use', input: {} }], stop_reason: 'max_tokens' }).cutOff).toBe(true);
    expect(PROVIDERS.openai.answer({ choices: [{ message: { content: '{"na' }, finish_reason: 'length' }] })).toMatchObject({
      json: undefined,
      cutOff: true,
    });
  });

  it('counts what an Anthropic call read from the cache', () => {
    const usage = { input_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 5, output_tokens: 1 };
    expect(PROVIDERS.anthropic.answer({ content: [], usage }).usage).toEqual({ inputTokens: 100, outputTokens: 1 });
  });

  it('limits an OpenAI answer by the current name, and by the older one for a server that knows no other', async () => {
    const settings: AiSettings = { provider: 'openai', model: 'm', connection: 'ai' };
    const sent: Record<string, unknown>[] = [];
    const g = new AiGateway({
      store: store(settings),
      http: (_t, _c, call) => {
        sent.push(call.body as Record<string, unknown>);
        return Promise.resolve(
          sent.length === 1
            ? { status: 400, ok: false, body: { error: { message: 'Unrecognized request argument: max_completion_tokens' } } }
            : { status: 200, ok: true, body: { choices: [{ message: { content: '{"name":"x","count":1}' } }] } },
        );
      },
    });
    expect((await g.generate(T, actor, request)).value).toEqual({ name: 'x', count: 1 });
    expect(sent[0]).toMatchObject({ max_completion_tokens: 8000 });
    expect(sent[0]).not.toHaveProperty('max_tokens');
    expect(sent[1]).toMatchObject({ max_tokens: 8000 });
    expect(sent[1]).not.toHaveProperty('max_completion_tokens');
  });

  const events = (...all: unknown[]): string => all.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
  const streams = {
    anthropic: events(
      { type: 'message_start', message: { usage: { input_tokens: 9, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"name":"Åsa",' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '"count":2}' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 4 } },
      { type: 'message_stop' },
    ),
    openai: `${events(
      { choices: [{ delta: { role: 'assistant' } }] },
      { choices: [{ delta: { content: '{"name":"Åsa",' } }] },
      { choices: [{ delta: { content: '"count":2}' }, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 9, completion_tokens: 4 } },
    )}data: [DONE]\n\n`,
  };
  it.each(['anthropic', 'openai'] as const)('hands over an answer of %s as it comes, whatever the size of the pieces', async (provider) => {
    const heard: unknown[] = [];
    const s = store({ provider, model: 'm', connection: 'ai' });
    const g = new AiGateway({
      store: s,
      http: (_t, _c, call) => {
        expect(call.body).toMatchObject({ stream: true });
        for (const piece of streams[provider].match(/[\s\S]{1,7}/g) ?? []) call.onText?.(piece);
        return Promise.resolve({ status: 200, ok: true, body: streams[provider] });
      },
    });
    const r = await g.generate(T, actor, { ...request, onPartial: (soFar) => heard.push(soFar) });
    expect(r.value).toEqual({ name: 'Åsa', count: 2 });
    expect(heard).toEqual([{ name: 'Åsa' }, { name: 'Åsa', count: 2 }]);
    expect(s.log[0]?.usage).toEqual({ inputTokens: 9, outputTokens: 4 });
  });

  it('asks for as much as the model writes when it refuses to be allowed more', async () => {
    const good = { name: 'x', count: 1 };
    const refusals = [
      'max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for claude-haiku-4-5-20251001',
      'max_completion_tokens is too large: 64000. This model supports at most 16384 completion tokens, whereas you provided 64000.',
    ];
    const wanted = [
      { provider: 'anthropic' as const, limit: 'max_tokens', most: 32_000 },
      { provider: 'openai' as const, limit: 'max_completion_tokens', most: 16_384 },
    ];
    for (const [i, { provider, limit, most }] of wanted.entries()) {
      const sent: Record<string, unknown>[] = [];
      const gateway = new AiGateway({
        store: store({ provider, model: 'm', connection: 'c' }),
        http: (_t, _c, call) => {
          sent.push(call.body as Record<string, unknown>);
          if (sent.length === 1) return Promise.resolve({ status: 400, ok: false, body: { error: { message: refusals[i] } } });
          return Promise.resolve({
            status: 200,
            ok: true,
            body:
              provider === 'anthropic'
                ? { content: [{ type: 'tool_use', input: good }], usage: {} }
                : { choices: [{ message: { content: JSON.stringify(good) } }], usage: {} },
          });
        },
      });
      expect((await gateway.generate(T, actor, { ...request, maxTokens: 64_000 })).value).toEqual(good);
      expect(sent.map((b) => b[limit])).toEqual([64_000, most]);
    }
  });

  it('reads retry-after as seconds or a date, within limits', () => {
    expect(waitFor('2', 0)).toBe(2_000);
    expect(waitFor('600', 0)).toBe(60_000);
    expect(waitFor(undefined, 2)).toBe(8_000);
    expect(waitFor('soon', 1)).toBe(4_000);
    expect(waitFor(new Date(Date.now() - 5_000).toUTCString(), 0)).toBe(0);
  });
});
