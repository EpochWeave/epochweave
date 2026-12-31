/**
 * Connectors through the platform (ADR 0038): a workspace connector imported from an API
 * description and saved, a connection checked against it, a workflow the assistant could propose
 * (AI text sent with a connector action), poll and webhook triggers, and the card a proposed
 * action gets. A local server stands in for the service (the development switch allows it).
 */
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;
let server: http.Server;
let base = '';
let now = new Date('2026-12-28T06:00:00Z');
const posted: { body: Record<string, unknown>; auth: string | undefined; idem: string | undefined }[] = [];
const items = [{ id: 1, title: 'Old task' }];
const modelCalls: string[] = [];

const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = (command: string, input: unknown): Promise<unknown> => p.bus.execute(ctxOf(owner), command, input);
/** What a proposed command's card would say (the assistant calls this before showing it). */
function preview(command: string, input: unknown): Promise<{ title?: string; destructive?: boolean }> {
  const c = p.registry.get(command);
  if (!c?.preview) throw new Error(`${command} has no preview`);
  return c.preview(ctxOf(owner), input as never);
}
async function code(x: Promise<unknown>): Promise<string> {
  try {
    await x;
    return 'OK';
  } catch (e) {
    return `${(e as { code?: string }).code ?? 'ERR'}: ${(e as Error).message}`;
  }
}

/** A chat tool's API, as its publisher would describe it. */
const CHAT_API = (server: string) => ({
  openapi: '3.0.0',
  info: { title: 'Team Chat', description: 'Messages for teams.' },
  servers: [{ url: server }],
  components: { securitySchemes: { token: { type: 'http', scheme: 'bearer' } } },
  security: [{ token: [] }],
  paths: {
    '/messages': {
      post: {
        operationId: 'postMessage',
        summary: 'Send a message',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['channel', 'text'],
                properties: { channel: { type: 'string' }, text: { type: 'string' } },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'sent',
            content: { 'application/json': { schema: { type: 'object', properties: { ts: { type: 'string' } } } } },
          },
        },
      },
    },
    '/tasks': { get: { operationId: 'listTasks', responses: { '200': { description: 'tasks' } } } },
  },
});

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      const ok = (body: unknown): void => {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      };
      if (req.headers.authorization !== 'Bearer chat-token') {
        res.writeHead(401, { 'content-type': 'application/json' }).end('{"message":"Bad token"}');
        return;
      }
      if (req.url === '/messages' && req.method === 'POST') {
        posted.push({
          body: JSON.parse(raw) as Record<string, unknown>,
          auth: req.headers.authorization,
          idem: req.headers['idempotency-key'] as string | undefined,
        });
        ok({ ts: `17000${String(posted.length)}`, ok: true });
      } else if (req.url === '/tasks') ok(items);
      else ok({});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  t = await createTestDatabase();
  p = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-connectors-test-${randomBytes(6).toString('hex')}`,
    },
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    allowPrivateNetworks: true,
    clock: { now: () => now },
    aiModel: (call) => {
      modelCalls.push(call.messages.map((m) => m.content).join('\n'));
      const json =
        call.schemaName === 'workflow_answers'
          ? { kind: 'A complaint', urgent: true, amount: 4500.5, day: null }
          : { text: 'Sales this week: 3 orders, KES 4,500.' };
      return Promise.resolve({ json, usage: { inputTokens: 10, outputTokens: 10 } });
    },
  });
  const s = await p.identity.signUp({ email: 'owner@connectors.test', password: PASS, displayName: 'Owner', workspaceName: 'Connectors' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  // This workspace writes its own connectors, which EpochWeave turns on per workspace (ADR 0039).
  await t.db.systemDb
    .insertInto('ew.workspace_switches')
    .values({ tenant_id: tenant, key: 'workspaceConnectors', enabled: true, updated_at: new Date(), updated_by: null })
    .execute();
  await p.access.flush();
});
afterAll(async () => {
  server.close();
  await p.close();
  await t.drop();
});

describe('connectors through commands', () => {
  it('imports an API description, keeps chosen operations and saves it as a workspace connector', async () => {
    const imported = (await run('connectors.import', { text: JSON.stringify(CHAT_API('https://chat.example.test')) })) as {
      definition: Record<string, unknown>;
      operations: { key: string }[];
      issues: unknown[];
    };
    expect(imported.operations.map((o) => o.key)).toEqual(['postMessage', 'listTasks']);
    expect(imported.issues).toEqual([]);
    // The test service is local, so its address comes from a field (any self-hosted service can do this).
    const definition = {
      ...imported.definition,
      key: 'team-chat',
      baseUrl: '{{fields.server}}',
      fields: [{ key: 'server', label: 'Server', type: 'text', required: true }, ...(imported.definition['fields'] as unknown[])],
      permissions: [{ key: 'post', label: 'Send messages', description: 'Posts to channels you name' }],
      actions: (imported.definition['actions'] as { key: string }[]).map((x) =>
        x.key === 'postMessage' ? { ...x, permission: 'post' } : x,
      ),
      triggers: [
        {
          key: 'newTask',
          name: 'New task',
          kind: 'poll',
          request: { method: 'GET', path: '/tasks' },
          idPath: 'id',
          intervalMinutes: 1,
          output: [{ key: 'title', label: 'Title' }],
        },
        {
          key: 'mention',
          name: 'Mentioned',
          kind: 'webhook',
          idPath: 'event_id',
          event: { path: 'type', equals: 'mention' },
          output: [{ key: 'who', label: 'Who', path: 'user' }],
        },
      ],
    };
    expect(((await run('connectors.check', { definition })) as { issues: unknown[] }).issues).toEqual([]);
    const saved = (await run('connectors.save', { definition })) as { version: number };
    expect(saved.version).toBe(1);
    const brief = (await run('connectors.catalog', { brief: true })) as { key: string; name: string }[];
    expect(brief).toEqual([
      { source: 'workspace', key: 'team-chat', name: 'Team Chat', summary: 'Messages for teams.', category: 'other' },
    ]);
  });

  it('checks a connection against its connector, and lists what it can do', async () => {
    const connection = {
      key: 'chat',
      kind: 'connector',
      name: 'Sales chat',
      config: { connector: 'team-chat', source: 'workspace', fields: { server: base } },
    };
    expect(await code(run('connections.define', { connection }))).toMatch(/Token is required/);
    await run('connections.define', {
      connection: { ...connection, config: { ...connection.config, permissions: ['post'] }, secrets: { token: 'chat-token' } },
    });
    expect(await run('connections.test', { key: 'chat' })).toEqual({ ok: true, detail: 'Team Chat answered 200' });
    const [abilities] = (await run('connections.actions', {})) as { actions: { key: string; kind: string }[] }[];
    expect(abilities?.actions.map((x) => [x.key, x.kind])).toEqual([
      ['postMessage', 'write'],
      ['listTasks', 'read'],
    ]);
    expect(await run('connections.read', { connection: 'chat', action: 'listTasks', input: {} })).toMatchObject({ ok: true, data: items });
    expect(await code(run('connections.read', { connection: 'chat', action: 'postMessage', input: { channel: 'x', text: 'y' } }))).toMatch(
      /FORBIDDEN: Send a message changes data/,
    );
    const access = (await run('workspace.myAccess', {})) as { capabilities: string[] };
    expect(access.capabilities).toContain('useConnections');
  });

  it('gives a proposed action a card titled by the action, and refuses one that would not run', async () => {
    expect(
      await preview('connections.act', { connection: 'chat', action: 'postMessage', input: { channel: '#sales', text: 'hi' } }),
    ).toEqual({
      title: 'Team Chat: Send a message (Sales chat)',
      destructive: false,
    });
    expect(await code(preview('connections.act', { connection: 'chat', action: 'postMessage', input: {} }))).toMatch(/Channel is required/);
  });
});

describe('workflows with connectors', () => {
  it('saves a proposed workflow that writes a summary with AI and posts it, with typed outputs and a stable idempotency key', async () => {
    const schema = (await run('workflows.schema', {})) as Record<string, unknown>;
    expect(JSON.stringify(schema)).toContain('connectorAction');
    const workflow = {
      name: 'Weekly sales summary',
      trigger: { type: 'manual' },
      steps: [
        {
          id: 'summary',
          type: 'aiAgent',
          instructions: 'Summarise the week for the sales channel',
          input: { $formula: 'today' },
          maxWords: 60,
        },
        {
          id: 'post',
          type: 'connectorAction',
          connection: 'chat',
          action: 'postMessage',
          input: { channel: '#sales', text: { $formula: 'summary.text' } },
          outputs: { ts: 'text' },
        },
        { id: 'check', type: 'fail', message: { $formula: '"posted " & post.ts' } },
      ],
    };
    expect(await preview('workflows.save', { key: 'weeklySales', workflow })).toEqual({
      title: 'Save the workflow "Weekly sales summary"',
    });
    expect(
      await code(
        run('workflows.save', {
          key: 'broken',
          workflow: { ...workflow, steps: [{ id: 'x', type: 'connectorAction', connection: 'chat' }] },
        }),
      ),
    ).toMatch(/VALIDATION_FAILED|INVALID/);
    await run('workflows.save', { key: 'weeklySales', workflow });
    const { runId } = (await run('workflows.start', { workflow: 'workflow:custom.weeklySales' })) as { runId: string };
    await p.workflows.tick();
    const r = (await run('workflows.run', { runId })) as {
      status: string;
      error?: { message: string };
      steps: { path: string; output: unknown }[];
    };
    // The last step fails on purpose to show the typed output reached a formula.
    expect(r.error?.message).toBe('posted 170001');
    expect(r.steps.find((s) => s.path === 'post')?.output).toEqual({ status: '200', ok: true, ts: '170001' });
    expect(posted[0]?.body).toEqual({ channel: '#sales', text: 'Sales this week: 3 orders, KES 4,500.' });
    expect(posted[0]?.idem).toMatch(/^[0-9a-f-]{36}$/);
    expect(modelCalls[0]).toContain('Summarise the week for the sales channel');
  });

  it('lets AI sort what came in and read values from it, for the steps after it', async () => {
    const questions = [
      {
        key: 'kind',
        label: 'What is it?',
        type: 'choice',
        choices: [
          { id: 'order', label: 'An order' },
          { id: 'complaint', label: 'A complaint' },
        ],
      },
      { key: 'urgent', label: 'Is it urgent?', type: 'bool' },
      { key: 'amount', label: 'The amount it names', type: 'number' },
      { key: 'day', label: 'The day it names', type: 'date' },
    ];
    const workflow = {
      name: 'Sort messages',
      trigger: { type: 'manual' },
      steps: [
        { id: 'read', type: 'aiAgent', instructions: 'Money is in shillings', input: 'I paid 4500.50 and nothing came!', questions },
        { id: 'sorted', type: 'onlyIf', when: 'read.kind = "complaint" AND read.urgent AND read.amount > 4000 AND ISBLANK(read.day)' },
        { id: 'check', type: 'fail', message: { $formula: '"half is " & TEXT(read.amount / 2)' } },
      ],
    };
    const wrong = {
      ...workflow,
      steps: [workflow.steps[0], { id: 'check', type: 'fail', message: { $formula: 'read.amount & read.text' } }],
    };
    expect(await code(run('workflows.save', { key: 'wrong', workflow: wrong }))).toMatch(/^VALIDATION_FAILED/);
    const twice = { ...workflow, steps: [{ ...workflow.steps[0], questions: [questions[1], questions[1]] }] };
    expect(await code(run('workflows.save', { key: 'twice', workflow: twice }))).toMatch(/key of its own/);
    await run('workflows.save', { key: 'sort', workflow });
    const { runId } = (await run('workflows.start', { workflow: 'workflow:custom.sort' })) as { runId: string };
    await p.workflows.tick();
    const r = (await run('workflows.run', { runId })) as { error?: { message: string }; steps: { path: string; output: unknown }[] };
    expect(r.steps.find((s) => s.path === 'read')?.output).toEqual({ kind: 'complaint', urgent: true, amount: '4500.5', day: null });
    expect(r.error?.message).toBe('half is 2250.25');
    expect(modelCalls.at(-1)).toContain('- kind: What is it?');
    // Trying it asks no model: it gives examples of the right kind.
    const asked = modelCalls.length;
    const tried = (await run('workflows.try', { props: workflow })) as { steps: { path: string; output: unknown }[] };
    expect(tried.steps.find((s) => s.path === 'read')?.output).toMatchObject({ kind: 'order', urgent: true, amount: '1' });
    expect(modelCalls).toHaveLength(asked);
  });

  it('polls a trigger: remembers what is there first, then starts one run per new item', async () => {
    await run('workflows.save', {
      key: 'onTask',
      workflow: {
        name: 'On new task',
        trigger: { type: 'connector', connection: 'chat', trigger: 'newTask', fields: { title: 'text' } },
        steps: [
          {
            id: 'tell',
            type: 'connectorAction',
            connection: 'chat',
            action: 'postMessage',
            input: { channel: '#tasks', text: { $formula: 'payload.title' } },
          },
        ],
      },
    });
    expect(await p.triggers.pollConnectors()).toBe(0);
    items.push({ id: 2, title: 'Call the supplier' });
    expect(await p.triggers.pollConnectors()).toBe(0);
    now = new Date(now.getTime() + 61_000);
    expect(await p.triggers.pollConnectors()).toBe(1);
    await p.workflows.tick();
    expect(posted.at(-1)?.body).toEqual({ channel: '#tasks', text: 'Call the supplier' });
    now = new Date(now.getTime() + 61_000);
    expect(await p.triggers.pollConnectors()).toBe(0);
  });

  it('receives a webhook trigger at its secret address, filters events and ignores repeats', async () => {
    await run('workflows.save', {
      key: 'onMention',
      workflow: {
        name: 'On mention',
        trigger: { type: 'connector', connection: 'chat', trigger: 'mention', fields: { who: 'text' }, condition: 'payload.who <> "bot"' },
        steps: [
          {
            id: 'tell',
            type: 'connectorAction',
            connection: 'chat',
            action: 'postMessage',
            input: { channel: '#mentions', text: { $formula: 'payload.who' } },
          },
        ],
      },
    });
    const { path } = (await run('workflows.connectorHook', { workflow: 'workflow:custom.onMention' })) as { path: string };
    expect(path).toMatch(new RegExp(`^/v1/hooks/connectors/${tenant}/ct_`));
    const token = path.split('/').at(-1) ?? '';
    const send = (body: unknown) =>
      p.triggers.receiveConnector(tenant, token, { 'content-type': 'application/json' }, JSON.stringify(body));
    expect(await send({ type: 'mention', event_id: 'e1', user: 'Wanjiru' })).toEqual({ started: 1, repeated: 0 });
    expect(await send({ type: 'mention', event_id: 'e1', user: 'Wanjiru' })).toEqual({ started: 0, repeated: 1 });
    expect(await send({ type: 'reaction', event_id: 'e2', user: 'Wanjiru' })).toEqual({ started: 0, repeated: 0 });
    expect(await send({ type: 'mention', event_id: 'e3', user: 'bot' })).toEqual({ started: 0, repeated: 0 });
    expect(await code(p.triggers.receiveConnector(tenant, 'ct_wrongwrongwrongwrongwrong', {}, '{}'))).toMatch(/NOT_FOUND/);
    await p.workflows.tick();
    expect(posted.at(-1)?.body).toEqual({ channel: '#mentions', text: 'Wanjiru' });
  });

  it('keeps connector triggers to their own workspace', async () => {
    const other = await p.identity.signUp({ email: 'other@connectors.test', password: PASS, displayName: 'Other', workspaceName: 'Other' });
    const mine = await p.db.tx(tenant, (q) => q.selectFrom('ew.workflow_connector_triggers').select('workflow').execute());
    const theirs = await p.db.tx(other.tenantId, (q) => q.selectFrom('ew.workflow_connector_triggers').select('workflow').execute());
    expect(mine.map((r) => r.workflow).sort()).toEqual(['workflow:custom.onMention', 'workflow:custom.onTask']);
    expect(theirs).toEqual([]);
  });

  it('refuses to remove a connector a connection uses', async () => {
    expect(await code(run('connectors.remove', { key: 'team-chat' }))).toMatch(/CONFLICT: Connections use team-chat: Sales chat/);
  });
});
