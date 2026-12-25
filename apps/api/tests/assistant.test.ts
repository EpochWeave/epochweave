/**
 * The assistant end to end (ADR 0037) with a scripted model: it reads as the person asking, runs
 * only read-only commands, links only to records it read, keeps each person's conversations
 * private, and drafts setup changes as proposals for people who manage the setup.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { ProviderCall } from '@ew/platform/ai-gateway';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { assistantCommands, composerCommands } from '@ew/composer/interview';
import { createApp } from '../src/http/create-app';

const PASS = 'a long and memorable passphrase';
let t: TestDatabase;
let platform: Platform;
let app: NestFastifyApplication;
let owner: { token: string; workspaceId: string };
let member = '';
let stranger = '';
/** Answers the scripted model gives, in order, and the calls it got. */
const script: unknown[] = [];
const calls: ProviderCall[] = [];

async function call(url: string, body: unknown, token: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await app
    .getHttpAdapter()
    .getInstance()
    .inject({ method: 'POST', url, payload: body as Record<string, unknown>, headers: { authorization: `Bearer ${token}` } });
  return { status: res.statusCode, json: res.body === '' ? {} : (JSON.parse(res.body) as Record<string, unknown>) };
}
const run = async <T = unknown>(name: string, input: unknown, token = owner.token): Promise<T> => {
  const r = await call(`/v1/workspaces/${owner.workspaceId}/commands/${name}`, input, token);
  if (r.status !== 200) throw Object.assign(new Error(String(r.json['message'])), { code: r.json['code'] });
  return r.json['result'] as T;
};
async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return String((e as { code?: string }).code);
  }
}

interface Answer {
  thread: string;
  answer: {
    text: string;
    records?: { object: string; id: string; label: string }[];
    table?: { columns: string[]; rows: string[][] };
    used?: { command: string; ok: boolean }[];
    proposal?: { request: string; blueprint: { objects: { name: string }[] }; modules: unknown[] };
  };
}

beforeAll(async () => {
  t = await createTestDatabase();
  const o = t.db.owner.options as { connectionString: string };
  const a = t.db.app.options as { connectionString: string };
  platform = await createPlatform({
    ownerUrl: o.connectionString,
    appUrl: a.connectionString,
    registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
    aiModel: (c) => {
      calls.push(c);
      const next = script.shift();
      if (next === undefined) return Promise.reject(new Error(`No scripted answer for ${c.schemaName}`));
      return Promise.resolve({ json: next, usage: { inputTokens: 10, outputTokens: 5 } });
    },
    commands: (s) => [...composerCommands(s), ...assistantCommands({ ...s, threads: s.assistantThreads })],
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-assistant-test-${randomBytes(6).toString('hex')}`,
    },
  });
  app = await createApp(platform, { AUTH_RATE_LIMIT: 100, WEB_URL: 'http://web.test' }, () => undefined);
  const signUp = async (email: string): Promise<{ token: string; workspaceId: string }> => {
    const res = await app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: 'POST',
        url: '/v1/auth/sign-up',
        payload: { email, password: PASS, displayName: email.split('@')[0] ?? email, workspaceName: email },
      });
    return res.json<{ token: string; workspaceId: string }>();
  };
  owner = await signUp('owner@assistant.test');
  const def = (id: string, type: string, props: Record<string, unknown>) => ({
    op: 'upsertEntry',
    entry: { op: 'define', id, type, props },
  });
  await run('metadata.apply', {
    expectedVersion: 0,
    changeSet: {
      title: 'Deals',
      source: 'user',
      ops: [
        def('object:custom.deal', 'object', { key: 'custom.deal', labelSingular: 'Deal', labelPlural: 'Deals', titleField: 'name' }),
        def('field:custom.deal.name', 'field', { object: 'custom.deal', key: 'name', type: 'text', label: 'Name', required: true }),
      ],
    },
  });
  await run('roles.define', {
    role: { key: 'seller', label: 'Seller', grants: { objects: { 'custom.deal': { read: 'own', create: true, update: 'own' } } } },
  });
  const join = async (email: string, role: string): Promise<string> => {
    const inv = await run<{ token: string }>('members.invite', { email, role });
    const s = await signUp(email);
    await call('/v1/auth/invitations/accept', { token: inv.token }, s.token);
    return s.token;
  };
  member = await join('seller@assistant.test', 'seller');
  stranger = await join('other@assistant.test', 'seller');
});
afterAll(async () => {
  await app.close();
  await platform.close();
  await t.drop();
});

describe('the assistant', () => {
  it('answers by reading as the person, links only records it read, and keeps the conversation', async () => {
    const mine = await run<{ id: string }>('records.create', { object: 'custom.deal', values: { name: 'Mill upgrade' } }, member);
    const theirs = await run<{ id: string }>('records.create', { object: 'custom.deal', values: { name: 'Owner secret deal' } });
    script.push(
      { kind: 'describe', commands: ['records.list'] },
      { kind: 'call', command: 'records.list', input: { object: 'custom.deal' } },
      {
        kind: 'answer',
        text: 'You have one deal: Mill upgrade.',
        records: [
          { object: 'custom.deal', id: mine.id, label: 'Mill upgrade' },
          { object: 'custom.deal', id: '0190f5a2-0000-7000-8000-00000000dead', label: 'Made up' },
        ],
        table: { columns: ['Deal'], rows: [['Mill upgrade']] },
      },
    );
    calls.length = 0;
    const r = await run<Answer>(
      'assistant.ask',
      { message: 'Which deals do I have?', page: { path: '/o/custom.deal', object: 'custom.deal' } },
      member,
    );
    expect(r.answer.text).toBe('You have one deal: Mill upgrade.');
    // The made-up record was not in what it read, so it is not linked.
    expect(r.answer.records).toEqual([{ object: 'custom.deal', id: mine.id, label: 'Mill upgrade' }]);
    expect(r.answer.table?.rows).toEqual([['Mill upgrade']]);
    expect(r.answer.used).toEqual([expect.objectContaining({ command: 'records.list', ok: true })]);
    // It read as the seller: their own deal only, never the owner's.
    const sent = calls.map((c) => c.messages.map((m) => m.content).join('\n')).join('\n');
    expect(sent).toContain('Mill upgrade');
    expect(sent).not.toContain('Owner secret deal');
    expect(sent).not.toContain(theirs.id);
    // The prompt names the page and offers no command that changes anything.
    expect(calls[0]?.system).toContain('object "custom.deal"');
    expect(calls[0]?.system).toContain('- records.list:');
    expect(calls[0]?.system).not.toMatch(/- records\.create:|- composer\.|- assistant\./);

    // The conversation continues with what was said before.
    script.push({ kind: 'answer', text: 'It is called Mill upgrade.' });
    calls.length = 0;
    const again = await run<Answer>('assistant.ask', { thread: r.thread, message: 'What was its name?' }, member);
    expect(again.thread).toBe(r.thread);
    expect(calls[0]?.messages.map((m) => m.content)).toEqual([
      'Which deals do I have?',
      'You have one deal: Mill upgrade.',
      'What was its name?',
    ]);
    const list = await run<{ id: string; title: string; messages: number }[]>('assistant.threads', {}, member);
    expect(list).toEqual([expect.objectContaining({ id: r.thread, title: 'Which deals do I have?', messages: 4 })]);
    const thread = await run<{ messages: { role: string; text: string }[] }>('assistant.thread', { id: r.thread }, member);
    expect(thread.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);

    // Conversations are private, owners included.
    expect(await code(run('assistant.thread', { id: r.thread }, stranger))).toBe('NOT_FOUND');
    expect(await code(run('assistant.thread', { id: r.thread }))).toBe('NOT_FOUND');
    expect(await run('assistant.threads', {}, stranger)).toEqual([]);
    await run('assistant.forget', { id: r.thread }, stranger); // does nothing to someone else's
    expect(await run<unknown[]>('assistant.threads', {}, member)).toHaveLength(1);
    await run('assistant.forget', { id: r.thread }, member);
    expect(await run('assistant.threads', {}, member)).toEqual([]);
  });

  it('never runs a command that changes anything, even when the model asks', async () => {
    const before = (await run<{ records: unknown[] }>('records.list', { object: 'custom.deal' })).records.length;
    script.push(
      { kind: 'call', command: 'records.create', input: { object: 'custom.deal', values: { name: 'Sneaky' } } },
      { kind: 'call', command: 'composer.draft', input: { description: 'Anything at all, please' } },
      { kind: 'answer', text: 'I can only read, so I could not add it.' },
    );
    calls.length = 0;
    const r = await run<Answer>('assistant.ask', { message: 'Add a deal called Sneaky' });
    expect(r.answer.text).toBe('I can only read, so I could not add it.');
    expect(r.answer.used).toBeUndefined();
    expect(calls[1]?.messages.at(-1)?.content).toMatch(/records\.create is not a command you can run here/);
    expect(calls[2]?.messages.at(-1)?.content).toMatch(/composer\.draft is not a command you can run here/);
    expect((await run<{ records: unknown[] }>('records.list', { object: 'custom.deal' })).records).toHaveLength(before);
  });

  it('says why a command failed, and stops after its steps', async () => {
    script.push(
      { kind: 'call', command: 'records.get', input: { object: 'custom.nothing', id: '0190f5a2-0000-7000-8000-000000000001' } },
      ...Array.from({ length: 7 }, () => ({ kind: 'describe', commands: ['records.get'] })),
    );
    calls.length = 0;
    const r = await run<Answer>('assistant.ask', { message: 'Open the thing' });
    expect(calls[1]?.messages[2]?.content).toMatch(/records\.get failed: /);
    expect(r.answer.text).toMatch(/could not finish/);
    expect(r.answer.used).toEqual([expect.objectContaining({ command: 'records.get', ok: false })]);
  });

  it('drafts a setup change as a proposal for people who manage the setup, and tells others who can', async () => {
    const blueprint = {
      summary: 'Deals get a lost reason',
      objects: [
        {
          name: 'Deal',
          plural: 'Deals',
          fields: [
            { name: 'Name', type: 'text', required: true },
            { name: 'Lost reason', type: 'text' },
          ],
        },
      ],
      scenarios: [],
    };
    script.push({ kind: 'propose', request: 'Add a lost reason to deals' }, blueprint);
    const r = await run<Answer>('assistant.ask', { message: 'Deals should have a lost reason' });
    expect(r.answer.proposal).toMatchObject({ request: 'Add a lost reason to deals', blueprint: { objects: [{ name: 'Deal' }] } });
    expect(Array.isArray(r.answer.proposal?.modules)).toBe(true);
    expect(r.answer.text).toMatch(/Nothing is added until you review and apply it/);
    // Nothing changed: the proposal is only a draft.
    const fields = (await run<{ components: { id: string }[] }>('metadata.resolved', {})).components.map((c) => c.id);
    expect(fields).not.toContain('field:custom.deal.lostReason');

    script.push({ kind: 'propose', request: 'Add a lost reason to deals' });
    const theirs = await run<Answer>('assistant.ask', { message: 'Deals should have a lost reason' }, member);
    expect(theirs.answer.proposal).toBeUndefined();
    expect(theirs.answer.text).toMatch(/needs someone who manages it/);
    expect(script).toEqual([]);
  });
});
