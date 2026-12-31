import { z } from 'zod';
import type { Actor } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import type { ChatMessage, ModelAnswer, ProviderCall, StructuredRequest, Usage } from '../domain/request';
import { objectSoFar } from '../domain/partial-json';
import type { AiSettings } from '../domain/settings';
import { eventReader } from '../infrastructure/event-stream';
import { PROVIDERS, providerError } from '../infrastructure/providers';

/** Send a request through a workspace connection (implemented by @ew/platform/connections). */
export type ConnectionHttp = (
  tenantId: string,
  connection: string,
  call: {
    method: 'POST';
    path: string;
    headers: Record<string, string>;
    body: unknown;
    timeoutMs: number;
    /** How long an answer may take while it keeps arriving. */
    longestMs?: number;
    /** Hears the text of a successful answer as it arrives. */
    onText?: (piece: string) => void;
  },
) => Promise<{ status: number; ok: boolean; body: unknown; headers?: Readonly<Record<string, string>> }>;

export interface GatewayStore {
  settings(tenantId: string): Promise<AiSettings | undefined>;
  record(tenantId: string, entry: { actor: Actor; purpose: string; provider: string; model: string; usage: Usage }): Promise<void>;
  month(tenantId: string): Promise<{ inputTokens: number; outputTokens: number }>;
}

/** A model the gateway can call directly, instead of a provider over HTTP (the fake in tests). */
export type DirectModel = (call: ProviderCall, onPartial?: (json: string) => void) => Promise<ModelAnswer>;

/** How many times a wrong answer is sent back with the reason before giving up. */
const RETRIES = 2;

/** A wrong answer goes back whole, so that the next one only corrects it. */
const MOST_REPEATED = 200_000;

/** The most an answer may grow to when the first one did not fit. */
const MOST_TOKENS = 64_000;
/** More than this can take longer than one silent request may. */
const LONG_ANSWER = 8000;
const LONGEST_MS = 600_000;

/** Statuses that mean "busy, ask again later": rate limited, unavailable, overloaded. */
const BUSY = new Set([429, 503, 529]);
const BUSY_RETRIES = 4;
const MAX_BUSY_WAIT_MS = 90_000;

/** How long to wait before asking again: what the provider says (seconds or a date), else 2, 4, 8, 16 s. */
export function waitFor(retryAfter: string | undefined, attempt: number): number {
  const fallback = 2_000 * 2 ** attempt;
  if (retryAfter === undefined || retryAfter.trim() === '') return fallback;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.ceil(seconds * 1000), 60_000);
  const at = Date.parse(retryAfter);
  return Number.isFinite(at) ? Math.min(Math.max(at - Date.now(), 0), 60_000) : fallback;
}

/**
 * The only way the platform calls a model. It picks the workspace's provider and model, asks for
 * an answer in a given shape, checks the answer, and records what each call cost.
 */
export class AiGateway {
  constructor(
    private readonly deps: {
      store: GatewayStore;
      http: ConnectionHttp;
      /** Replaces providers entirely (tests, evals). */
      direct?: DirectModel;
      /** Hears why an answer was asked for again: each time costs as much as the first. */
      onRefused?: (purpose: string, reasons: readonly string[]) => void;
      timeoutMs?: number;
      /** Waits between retries of a busy provider (tests pass a fake). */
      sleep?: (ms: number) => Promise<void>;
    },
  ) {}

  async configured(tenantId: string): Promise<boolean> {
    return this.deps.direct !== undefined || (await this.deps.store.settings(tenantId)) !== undefined;
  }

  async generate<T>(tenantId: string, actor: Actor, req: StructuredRequest<T>): Promise<{ value: T; usage: Usage }> {
    const settings = await this.deps.store.settings(tenantId);
    if (!settings && !this.deps.direct)
      throw new DomainError('NOT_CONFIGURED', 'AI is not set up in this workspace. Choose a provider and model under Settings, AI.');
    if (settings?.monthlyTokenLimit !== undefined) {
      const used = await this.deps.store.month(tenantId);
      if (used.inputTokens + used.outputTokens >= settings.monthlyTokenLimit)
        throw new DomainError(
          'RATE_LIMITED',
          'This workspace has used its AI tokens for the month. An owner can raise the limit under Settings, AI.',
        );
    }
    const jsonSchema = z.toJSONSchema(req.schema, { target: 'draft-7', unrepresentable: 'any' }) as Record<string, unknown>;
    const messages: ChatMessage[] = [...req.messages];
    const total = { inputTokens: 0, outputTokens: 0 };
    let maxTokens = req.maxTokens ?? 8000;
    const { onPartial } = req;
    const heard =
      onPartial &&
      ((json: string): void => {
        const soFar = objectSoFar(json);
        if (soFar) onPartial(soFar);
      });
    for (let attempt = 0; ; attempt++) {
      const call: ProviderCall = {
        model: settings?.model ?? 'fake',
        system: req.system,
        messages,
        schemaName: req.schemaName,
        jsonSchema,
        maxTokens,
      };
      const answer = await this.call(tenantId, settings, call, heard);
      total.inputTokens += answer.usage.inputTokens;
      total.outputTokens += answer.usage.outputTokens;
      await this.deps.store.record(tenantId, {
        actor,
        purpose: req.purpose,
        provider: settings?.provider ?? 'direct',
        model: call.model,
        usage: answer.usage,
      });
      if (answer.cutOff) {
        // Asking for the same again would be cut off at the same place, and paid for again.
        if (maxTokens >= MOST_TOKENS || attempt >= RETRIES)
          throw new DomainError('UPSTREAM_FAILED', 'The answer is too long for the model. Ask for less at a time.');
        maxTokens = Math.min(maxTokens * 2, MOST_TOKENS);
        this.deps.onRefused?.(req.purpose, ['cut off']);
        continue;
      }
      const parsed = req.schema.safeParse(answer.json);
      if (parsed.success) return { value: parsed.data, usage: total };
      if (answer.json === undefined && attempt >= RETRIES) throw new DomainError('UPSTREAM_FAILED', 'The model gave no structured answer');
      if (attempt >= RETRIES)
        throw new DomainError('UPSTREAM_FAILED', `The model's answer did not have the expected shape after ${String(RETRIES + 1)} tries`, {
          issues: parsed.error.issues.slice(0, 10).map((i) => `${i.path.join('.')}: ${i.message}`),
        });
      const reasons = parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(answer)'}: ${i.message}`);
      this.deps.onRefused?.(req.purpose, reasons);
      // Tell the model what was wrong, and ask again.
      messages.push(
        { role: 'assistant', content: (JSON.stringify(answer.json) ?? '(no JSON)').slice(0, MOST_REPEATED) },
        {
          role: 'user',
          content: `That answer does not match the required shape:\n${reasons.map((r) => `- ${r}`).join('\n')}\nAnswer again, fixing these.`,
        },
      );
    }
  }

  private async call(
    tenantId: string,
    settings: AiSettings | undefined,
    call: ProviderCall,
    onPartial?: (json: string) => void,
  ): Promise<ModelAnswer> {
    if (this.deps.direct) return this.deps.direct(call, onPartial);
    if (!settings) throw new DomainError('NOT_CONFIGURED', 'AI is not set up in this workspace');
    const p = PROVIDERS[settings.provider];
    // A long answer comes in pieces also when nobody listens: silence then tells a lost one from a slow one.
    const stream = onPartial !== undefined || call.maxTokens > LONG_ANSWER;
    let olderLimit = false;
    let { maxTokens } = call;
    const send = async () => {
      const req = p.request({ ...call, maxTokens }, { stream, olderLimit });
      const answer = p.collect();
      let json = '';
      const read = eventReader((event) => {
        const more = answer.add(event);
        if (more === '') return;
        json += more;
        onPartial?.(json);
      });
      const r = await this.deps.http(tenantId, settings.connection, {
        method: 'POST',
        path: req.path,
        headers: { ...req.headers, ...(stream ? { accept: 'text/event-stream' } : {}) },
        body: req.body,
        timeoutMs: this.deps.timeoutMs ?? 170_000,
        ...(stream ? { onText: read, longestMs: LONGEST_MS } : {}),
      });
      // A server that does not stream answers whole all the same.
      if (!stream || !r.ok || typeof r.body !== 'string') return r;
      read('\n');
      return { ...r, body: answer.body() };
    };
    // A busy provider (rate limited or overloaded) is asked again a few times, as long as it says
    // to wait (retry-after) or with growing pauses, within a bounded total wait.
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let res = await send();
    for (let refused = 0; refused < 2 && res.status === 400; refused++) {
      const { message } = providerError(400, res.body);
      const allowed = mostAllowed(message, maxTokens);
      if (allowed !== undefined) maxTokens = allowed;
      else if (message.includes('max_completion_tokens') && !olderLimit) olderLimit = true;
      else break;
      res = await send();
    }
    let waited = 0;
    for (let attempt = 0; attempt < BUSY_RETRIES && BUSY.has(res.status); attempt++) {
      const ms = waitFor(res.headers?.['retry-after'], attempt);
      if (waited + ms > MAX_BUSY_WAIT_MS) break;
      await sleep(ms);
      waited += ms;
      res = await send();
    }
    if (!res.ok) throw providerError(res.status, res.body);
    return p.answer(res.body);
  }
}

/** The most a model writes, when it refuses to be allowed more: "64000 > 32000, which is the maximum allowed". */
function mostAllowed(refusal: string, asked: number): number | undefined {
  if (!/max_(completion_)?tokens|output tokens|completion tokens/.test(refusal)) return undefined;
  const numbers = [...refusal.matchAll(/\d[\d,]*/g)].map((m) => Number(m[0].replace(/,/g, ''))).filter((n) => n >= 1000 && n < asked);
  return numbers.length > 0 ? Math.max(...numbers) : undefined;
}

/**
 * A scripted model for tests and evals: each call gets the next answer (`{ json }`, or `{ from }`
 * computed from the call), so prompts and retries can be tested without a provider.
 */
export type ScriptedAnswer = { readonly json: unknown; readonly cutOff?: boolean } | { readonly from: (call: ProviderCall) => unknown };

export function scriptedModel(answers: readonly ScriptedAnswer[]): DirectModel & { calls: ProviderCall[] } {
  const calls: ProviderCall[] = [];
  const fn = (call: ProviderCall, onPartial?: (json: string) => void): Promise<ModelAnswer> => {
    calls.push(call);
    const next = answers[calls.length - 1];
    if (next === undefined) return Promise.reject(new Error(`The scripted model has no answer for call ${String(calls.length)}`));
    const json = 'from' in next ? next.from(call) : next.json;
    const text = JSON.stringify(json) ?? '';
    for (let end = 12; end < text.length + 12; end += 12) onPartial?.(text.slice(0, end));
    return Promise.resolve({
      json,
      usage: { inputTokens: 100, outputTokens: 50 },
      ...('cutOff' in next && next.cutOff ? { cutOff: true } : {}),
    });
  };
  return Object.assign(fn, { calls });
}
