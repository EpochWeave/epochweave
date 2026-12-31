import { z } from 'zod';
import type { Blueprint } from '@ew/composer/blueprint';
import type { AiGateway, ChatMessage } from '@ew/platform/ai-gateway';
import { defineCommand, type AnyCommand, type CommandContext, type MetadataPipeline } from '@ew/platform/commands';
import { DomainError } from '@ew/shared/utils';
import {
  ACTION_MINUTES,
  ASSISTANT_PROMPT_VERSION,
  MAX_STEPS,
  RESULT_CHARS,
  assistantPrompt,
  stepSchema,
  type CatalogCommand,
  type PageContext,
  type Step,
} from '../domain/assistant';
import { existingObjects } from '../domain/existing';

export interface AnswerRecord {
  readonly object: string;
  readonly id: string;
  readonly label: string;
}

/** One message of a conversation, as stored and shown. */
export interface AssistantMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly at: string;
  readonly page?: PageContext;
  readonly records?: readonly AnswerRecord[];
  readonly table?: { readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] };
  /** A drafted setup change, to review in Build with AI. */
  readonly proposal?: {
    readonly request: string;
    readonly blueprint: unknown;
    readonly matches: unknown;
    readonly modules: unknown;
  };
  /** A change it proposed, waiting for the person to confirm or cancel (spec assistant section 2). */
  readonly action?: AssistantAction;
  /** The commands it ran to answer, for "how did it know". */
  readonly used?: readonly { readonly command: string; readonly title: string; readonly ok: boolean }[];
}

/** A proposed change: what would run, as the person, once they confirm. */
export interface AssistantAction {
  readonly id: string;
  readonly command: string;
  readonly title: string;
  readonly input: Record<string, unknown>;
  /** What it will do, in the assistant's words. */
  readonly text: string;
  readonly destructive: boolean;
  /** The records it touches, named as the person can see them. */
  readonly records: readonly AnswerRecord[];
  readonly status: 'waiting' | 'running' | 'done' | 'cancelled' | 'failed' | 'expired';
  readonly expiresAt: string;
  readonly error?: string;
}

/**
 * Each person's conversations (implemented in @ew/runtime/server under row-level security). The
 * store keeps messages as JSON it does not read; the assistant checks them when it loads them.
 */
export interface AssistantThreadsPort {
  list(tenantId: string, userId: string): Promise<{ id: string; title: string; updatedAt: string; messages: number }[]>;
  get(
    tenantId: string,
    userId: string,
    id: string,
  ): Promise<{ id: string; title: string; messages: readonly unknown[]; updatedAt: string } | undefined>;
  save(tenantId: string, userId: string, t: { id?: string; title: string; messages: readonly unknown[] }): Promise<{ id: string }>;
  remove(tenantId: string, userId: string, id: string): Promise<void>;
}

/** Stored messages, keeping only those with the shape of a message (older or damaged ones go). */
function asMessages(stored: readonly unknown[]): AssistantMessage[] {
  return stored.filter((m): m is AssistantMessage => {
    if (typeof m !== 'object' || m === null) return false;
    const r = m as Record<string, unknown>;
    return (r['role'] === 'user' || r['role'] === 'assistant') && typeof r['text'] === 'string' && typeof r['at'] === 'string';
  });
}

/** One of the person's conversations, with its messages checked. */
async function load(threads: AssistantThreadsPort, tenantId: string, userId: string, id: string) {
  const t = await threads.get(tenantId, userId, id);
  return t ? { ...t, messages: asMessages(t.messages) } : undefined;
}

/** What the assistant builds on (the platform's services; see @ew/runtime/server). */
export interface AssistantServices {
  readonly ai: Pick<AiGateway, 'generate'>;
  readonly pipeline: MetadataPipeline;
  /**
   * Commands marked for the assistant (`ai: true`); running read-only ones as the person; checking
   * an input against a command's schema; and running a change the person confirmed.
   */
  readonly commands: {
    catalog(): readonly CatalogCommand[];
    run(ctx: CommandContext, name: string, input: unknown): Promise<unknown>;
    check(name: string, input: unknown): string | undefined;
    /** The card's title and red mark for this input; throws a DomainError when it would not run. */
    preview(ctx: CommandContext, name: string, input: unknown): Promise<{ title: string; destructive: boolean }>;
    act(ctx: CommandContext, name: string, input: unknown): Promise<unknown>;
  };
  readonly newId: () => string;
  readonly threads: AssistantThreadsPort;
  readonly now: () => Date;
}

const personOf = (actor: CommandContext['actor']): string => {
  if (actor.type === 'user') return actor.id;
  if (actor.type === 'agent') return actor.onBehalfOf;
  throw new DomainError('FORBIDDEN', 'Only people have conversations with the assistant');
};

const pageSchema = z
  .object({
    path: z.string().max(300).optional(),
    object: z.string().max(120).optional(),
    record: z.uuid().optional(),
    report: z.string().max(200).optional(),
  })
  .optional();

/** Says the words of an answer as they are written. The steps before it are the assistant's own business. */
function answerSoFar(progress: NonNullable<CommandContext['progress']>): (step: Readonly<Record<string, unknown>>) => void {
  let said = '';
  return ({ kind, text }) => {
    if (kind !== 'answer' || typeof text !== 'string' || text === said) return;
    said = text;
    progress({ text });
  };
}

/** Messages the model sees from earlier in the conversation. */
const HISTORY = 20;

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}… (cut: ${String(s.length - n)} more characters)` : s);

function dayIn(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * The assistant (ADR 0037): questions answered by reading the workspace as the person, and setup
 * changes drafted as proposals, from one conversation.
 */
export function assistantCommands(services: AssistantServices): AnyCommand[] {
  const catalog = (): readonly CatalogCommand[] => services.commands.catalog();

  /** The records a command's input names (object with id or ids), as the person can see them. */
  const named = async (ctx: CommandContext, input: Record<string, unknown>): Promise<AnswerRecord[]> => {
    const object = typeof input['object'] === 'string' ? input['object'] : undefined;
    const ids = [input['id'], input['record'], ...(Array.isArray(input['ids']) ? (input['ids'] as unknown[]) : [])].filter(
      (x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x),
    );
    if (object === undefined || ids.length === 0) return [];
    try {
      const { titles } = (await services.commands.run(ctx, 'records.titles', { object, ids })) as { titles: Record<string, string> };
      return ids.map((id) => ({ object, id, label: titles[id] ?? 'A record you cannot see' }));
    } catch {
      return ids.map((id) => ({ object, id, label: 'A record you cannot see' }));
    }
  };

  /** Run the steps for one question; the answer, as the assistant's message. */
  const think = async (
    ctx: CommandContext,
    history: readonly AssistantMessage[],
    message: string,
    page: PageContext | undefined,
  ): Promise<AssistantMessage> => {
    const resolved = await services.pipeline.resolved(ctx.tenantId);
    const ws = (await services.commands.run(ctx, 'workspace.settings', {})) as {
      name: string;
      locale: { timeZone: string; baseCurrency: string };
    };
    const mayChangeSetup = await ctx.access.can('manageMetadata');
    const tools = catalog();
    const byName = new Map(tools.map((t) => [t.name, t]));
    // Only those this person opens: a name says something too.
    const reports = ((await services.commands.run(ctx, 'reports.list', {})) as { id: string; name: string }[]).map(({ id, name }) => ({
      id,
      name,
    }));
    const system = assistantPrompt({
      workspace: ws.name,
      today: dayIn(services.now(), ws.locale.timeZone),
      timeZone: ws.locale.timeZone,
      currency: ws.locale.baseCurrency,
      objects: existingObjects(resolved.components),
      reports,
      catalog: tools,
      page,
      mayChangeSetup,
    });
    const messages: ChatMessage[] = [
      ...history.slice(-HISTORY).map((m): ChatMessage => ({
        role: m.role,
        content: m.proposal
          ? `${m.text}\n(Proposed setup change: ${m.proposal.request})`
          : m.action
            ? `${m.text}\n(Proposed ${m.action.command}; ${m.action.status === 'done' ? 'the person confirmed it and it ran' : m.action.status === 'waiting' ? 'the person has not confirmed it yet' : `it did not run: ${m.action.status}`})`
            : m.text,
      })),
      { role: 'user', content: message },
    ];
    const used: { command: string; title: string; ok: boolean }[] = [];
    let read = '';
    const answer = (text: string, extra: Partial<AssistantMessage> = {}): AssistantMessage => ({
      role: 'assistant',
      text,
      at: services.now().toISOString(),
      ...extra,
      ...(used.length > 0 ? { used } : {}),
    });

    for (let n = 0; n < MAX_STEPS; n++) {
      const { value: step } = await services.ai.generate<Step>(ctx.tenantId, ctx.actor, {
        purpose: `assistant.step@${ASSISTANT_PROMPT_VERSION}`,
        system,
        messages,
        schema: stepSchema,
        schemaName: 'step',
        maxTokens: 4000,
        ...(ctx.progress ? { onPartial: answerSoFar(ctx.progress) } : {}),
      });
      messages.push({ role: 'assistant', content: JSON.stringify(step) });

      if (step.kind === 'answer') {
        // A link must point to a record the commands returned, never to one the model made up.
        const records = (step.records ?? []).filter((r) => read.includes(r.id));
        return answer((step.text ?? '').trim(), {
          ...(records.length > 0 ? { records } : {}),
          ...(step.table && step.table.rows.length > 0 ? { table: step.table } : {}),
        });
      }
      if (step.kind === 'propose') {
        const request = (step.request ?? '').trim();
        if (!mayChangeSetup)
          return answer('Changing how the workspace is set up needs someone who manages it. They can make this change in Build with AI.');
        const drafted = (await services.commands.run(ctx, 'composer.draft', { description: request, answers: [] })) as {
          blueprint: Blueprint;
          matches: unknown;
        };
        const suggested = (await services.commands.run(ctx, 'composer.suggestModules', { blueprint: drafted.blueprint })) as {
          modules: unknown;
        };
        const { objects, documents = [], reports = [], workflows = [] } = drafted.blueprint;
        const names = [...objects, ...documents, ...reports, ...workflows].map((x) => x.name);
        return answer(
          `Here is the change, ready to check: ${names.join(', ')}. Nothing is added until you review and apply it in Build with AI.`,
          { proposal: { request, blueprint: drafted.blueprint, matches: drafted.matches, modules: suggested.modules } },
        );
      }
      if (step.kind === 'describe') {
        const text = (step.commands ?? [])
          .map((c) => {
            const t = byName.get(c);
            return t ? `${c} input schema: ${cut(JSON.stringify(t.input), 3000)}` : `${c}: not a command you can run here.`;
          })
          .join('\n\n');
        messages.push({ role: 'user', content: text });
        continue;
      }
      const command = step.command ?? '';
      const tool = byName.get(command);
      if (!tool) {
        messages.push({ role: 'user', content: `${command} is not a command you can use here. Use only the commands listed.` });
        continue;
      }
      if (step.kind === 'act') {
        if (tool.readOnly) {
          messages.push({ role: 'user', content: `${command} only reads: run it with "call".` });
          continue;
        }
        const input = step.input ?? {};
        const problem = services.commands.check(command, input);
        if (problem !== undefined) {
          messages.push({ role: 'user', content: `That input for ${command} is not valid: ${problem}. Fix it and propose again.` });
          continue;
        }
        // What the card says depends on the input for some commands (which service action, which workflow).
        let card: { title: string; destructive: boolean };
        try {
          card = await services.commands.preview(ctx, command, input);
        } catch (e) {
          if (!(e instanceof DomainError)) throw e;
          messages.push({ role: 'user', content: `That ${command} would not run: ${e.message}. Fix it and propose again.` });
          continue;
        }
        // Nothing runs here: the change waits for the person's confirmation.
        const action: AssistantAction = {
          id: services.newId(),
          command,
          title: card.title,
          input,
          text: (step.text ?? '').trim(),
          destructive: card.destructive,
          records: await named(ctx, input),
          status: 'waiting',
          expiresAt: new Date(services.now().getTime() + ACTION_MINUTES * 60_000).toISOString(),
        };
        return answer(action.text, { action });
      }
      // A call reads: changing commands are only ever proposed.
      if (!tool.readOnly) {
        messages.push({
          role: 'user',
          content: `${command} changes data, so it can't run here. Propose it with "act" if the person asked for it.`,
        });
        continue;
      }
      ctx.progress?.({ doing: tool.title });
      try {
        const result = JSON.stringify(await services.commands.run(ctx, command, step.input ?? {}));
        read += result;
        used.push({ command, title: tool.title, ok: true });
        messages.push({ role: 'user', content: `Result of ${command}:\n${cut(result, RESULT_CHARS)}` });
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        used.push({ command, title: tool.title, ok: false });
        messages.push({
          role: 'user',
          content: `${command} failed: ${e.code}: ${e.message}${e.details !== undefined ? ` ${cut(JSON.stringify(e.details), 1500)}` : ''}`,
        });
      }
    }
    return answer('I could not finish looking that up in the steps I have. Try asking something narrower.');
  };

  return [
    defineCommand({
      name: 'assistant.ask',
      title: 'Ask the assistant',
      description:
        'Ask a question about the workspace, answered by reading it as you (only read-only commands, your access), or ask for a setup change, drafted as a proposal to review in Build with AI. Continues a conversation when given its id.',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Assistant panel', ai: true },
      input: z.object({ thread: z.uuid().optional(), message: z.string().trim().min(1).max(4000), page: pageSchema }),
      handler: async (ctx, i) => {
        const me = personOf(ctx.actor);
        const earlier = i.thread !== undefined ? await load(services.threads, ctx.tenantId, me, i.thread) : undefined;
        if (i.thread !== undefined && !earlier) throw new DomainError('NOT_FOUND', 'No such conversation');
        const asked: AssistantMessage = {
          role: 'user',
          text: i.message,
          at: services.now().toISOString(),
          ...(i.page ? { page: i.page } : {}),
        };
        const reply = await think(ctx, earlier?.messages ?? [], i.message, i.page);
        const title = earlier?.title ?? cut(i.message.replace(/\s+/g, ' '), 80);
        const saved = await services.threads.save(ctx.tenantId, me, {
          ...(earlier ? { id: earlier.id } : {}),
          title,
          messages: [...(earlier?.messages ?? []), asked, reply],
        });
        return { thread: saved.id, title, question: asked, answer: reply };
      },
    }),
    defineCommand({
      name: 'assistant.confirm',
      title: 'Confirm or cancel a proposed change',
      description:
        'Run a change the assistant proposed in your conversation, as you and with your access, or cancel it. Each proposal runs at most once and waits 15 minutes.',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Assistant panel > Confirm', ai: true },
      input: z.object({ thread: z.uuid(), action: z.uuid(), decision: z.enum(['confirm', 'cancel']) }),
      handler: async (ctx, i) => {
        const me = personOf(ctx.actor);
        const thread = await load(services.threads, ctx.tenantId, me, i.thread);
        const at = thread?.messages.findIndex((m) => m.action?.id === i.action) ?? -1;
        const found = thread?.messages[at]?.action;
        if (!thread || !found) throw new DomainError('NOT_FOUND', 'No such proposed change');
        if (found.status !== 'waiting') throw new DomainError('CONFLICT', `This change was already ${found.status}`);
        const save = async (status: AssistantAction['status'], reply: AssistantMessage | undefined, error?: string) => {
          const messages = thread.messages.map((m, k) =>
            k === at && m.action ? { ...m, action: { ...m.action, status, ...(error !== undefined ? { error } : {}) } } : m,
          );
          await services.threads.save(ctx.tenantId, me, {
            id: thread.id,
            title: thread.title,
            messages: reply ? [...messages, reply] : messages,
          });
          return { thread: thread.id, messages: reply ? [...messages, reply] : messages };
        };
        const say = (text: string, extra: Partial<AssistantMessage> = {}): AssistantMessage => ({
          role: 'assistant',
          text,
          at: services.now().toISOString(),
          ...extra,
        });
        if (i.decision === 'cancel') return save('cancelled', say('Cancelled. Nothing was changed.'));
        if (new Date(found.expiresAt).getTime() < services.now().getTime())
          return save('expired', say('That proposal waited too long, so nothing was changed. Ask again if you still want it.'));
        // Marked as running first, so a second confirmation of the same proposal finds it taken.
        await save('running', undefined);
        try {
          const result = await services.commands.act(ctx, found.command, found.input);
          const made =
            typeof result === 'object' && result !== null && typeof (result as { id?: unknown }).id === 'string'
              ? await named(ctx, { ...found.input, id: (result as { id: string }).id })
              : found.records;
          return await save('done', say(`Done: ${found.title.toLowerCase()}.`, made.length > 0 ? { records: made } : {}));
        } catch (e) {
          if (!(e instanceof DomainError)) throw e;
          return save('failed', say(`That did not work: ${e.message}`), e.message);
        }
      },
    }),
    defineCommand({
      name: 'assistant.threads',
      title: 'Your conversations',
      description: 'Your conversations with the assistant in this workspace, newest first.',
      requires: 'member',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Assistant panel > History', ai: true },
      input: z.object({}),
      handler: (ctx) => services.threads.list(ctx.tenantId, personOf(ctx.actor)),
    }),
    defineCommand({
      name: 'assistant.thread',
      title: 'A conversation',
      description: 'One of your conversations with the assistant, with its messages.',
      requires: 'member',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Assistant panel > History > a conversation', ai: true },
      input: z.object({ id: z.uuid() }),
      handler: async (ctx, i) => {
        const t = await load(services.threads, ctx.tenantId, personOf(ctx.actor), i.id);
        if (!t) throw new DomainError('NOT_FOUND', 'No such conversation');
        return t;
      },
    }),
    defineCommand({
      name: 'assistant.forget',
      title: 'Delete a conversation',
      description: 'Delete one of your conversations with the assistant.',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Assistant panel > History > Delete', ai: true },
      input: z.object({ id: z.uuid() }),
      handler: async (ctx, i) => {
        await services.threads.remove(ctx.tenantId, personOf(ctx.actor), i.id);
        return { removed: true };
      },
    }),
  ];
}
