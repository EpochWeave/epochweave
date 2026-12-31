/**
 * The harness end to end on the real platform (Postgres and OpenFGA, as the API tests use), with a
 * scripted model standing in for the provider.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assistantCommands, composerCommands } from '@ew/composer/interview';
import type { ProviderCall } from '@ew/platform/ai-gateway';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { everyday } from '../src/application/everyday';
import { runAll } from '../src/application/harness';
import type { EvalCase } from '../src/domain/cases';
import { summarize } from '../src/domain/score';

const lease = {
  summary: 'Leases of flats to tenants.',
  objects: [
    {
      name: 'Lease',
      plural: 'Leases',
      fields: [
        { name: 'Unit', type: 'text', required: true },
        { name: 'Monthly rent', type: 'money', currency: 'KES' },
        { name: 'Tenant', type: 'relation', linksTo: 'Tenant' },
      ],
      statusFlow: {
        name: 'Lease stages',
        start: 'Draft',
        states: [{ name: 'Draft' }, { name: 'Signed' }, { name: 'Ended', final: true }],
        moves: [
          { name: 'Sign', from: 'Draft', to: 'Signed' },
          { name: 'End', from: 'Signed', to: 'Ended' },
        ],
      },
    },
    { name: 'Tenant', plural: 'Tenants', fields: [{ name: 'Full name', type: 'text', required: true }] },
  ],
  scenarios: [
    {
      name: 'A lease is signed, then ended',
      steps: [
        { do: 'create', object: 'Tenant', as: 'amani', values: { 'Full name': 'Amani' } },
        { do: 'create', object: 'Lease', as: 'flat', values: { Unit: '4B', Tenant: 'amani' } },
        { do: 'cannotMove', record: 'flat', move: 'End' },
        { do: 'move', record: 'flat', move: 'Sign' },
        { do: 'move', record: 'flat', move: 'End' },
      ],
    },
  ],
};
const wrongScenario = {
  ...lease,
  scenarios: [
    {
      name: 'Expects the wrong name',
      steps: [
        { do: 'create', object: 'Tenant', as: 'x', values: { 'Full name': 'X' } },
        { do: 'check', record: 'x', field: 'Full name', equals: 'Y' },
      ],
    },
  ],
};

/** Answers by what is asked: the description says which case it is. */
function model(
  call: ProviderCall,
  onPartial?: (json: string) => void,
): Promise<{ json: unknown; usage: { inputTokens: number; outputTokens: number } }> {
  const text = call.messages.map((m) => m.content).join('\n');
  const usage = { inputTokens: 100, outputTokens: 40 };
  if (call.schemaName === 'interview')
    return Promise.resolve({
      json: {
        summary: 'Rentals',
        questions: [{ id: 'deposit', question: 'Do you take a deposit?', why: 'Deposit field', suggestedAnswer: 'Yes' }],
      },
      usage,
    });
  if (call.schemaName === 'workflow_answers')
    return Promise.resolve({
      json: { kind: 'Something is broken', urgent: true, paid: 12500, bought: '2026-03-03', phone: null },
      usage,
    });
  if (call.schemaName === 'changes' && text.includes('Phone repairs'))
    return Promise.resolve({
      json: {
        objects: [
          {
            name: 'Repair',
            plural: 'Repairs',
            fields: [
              { name: 'Phone', type: 'text', required: true },
              { name: 'Price', type: 'money', currency: 'KES' },
              { name: 'Paid', type: 'money', currency: 'KES' },
              { name: 'Owed', type: 'money', currency: 'KES', calculated: { formula: '[Price] - [Paid]', emptyIsZero: true } },
              { name: 'Came in', type: 'date', startsWith: 'today' },
            ],
            statusFlow: {
              name: 'Repair stages',
              start: 'In',
              states: [{ name: 'In' }, { name: 'Collected', final: true }],
              moves: [{ name: 'Collect', from: 'In', to: 'Collected' }],
            },
            rules: [
              { name: 'Paid', move: 'Collect', conditions: [{ field: 'Owed', is: 'equal', value: 0 }], message: 'It is not fully paid' },
            ],
          },
        ],
        scenarios: [
          {
            name: 'Paid first',
            steps: [
              { do: 'create', object: 'Repair', as: 'repair2', values: { Phone: 'Itel', Price: 500 } },
              { do: 'cannotMove', record: 'repair2', move: 'Collect', because: 'Paid' },
            ],
          },
        ],
      },
      usage,
    });
  if (call.schemaName === 'step') {
    const json = { kind: 'answer', text: 'The tank is worth the most; together they are worth 15,500.' };
    const written = JSON.stringify(json);
    for (let end = 20; end < written.length + 20; end += 20) onPartial?.(written.slice(0, end));
    return Promise.resolve({ json, usage });
  }
  if (text.includes('this broken case')) return Promise.resolve({ json: { summary: 'x', objects: [] }, usage });
  return Promise.resolve({ json: text.includes('the wrong scenario case') ? wrongScenario : lease, usage });
}

const expectLease = [{ names: ['lease'], flow: true }, { names: ['tenant'] }, { names: ['unit', 'flat'] }];
const cases: EvalCase[] = [
  { id: 'good', industry: 'property', lang: 'en', description: 'We rent out flats and track leases and tenants.', expect: expectLease },
  { id: 'wrong', industry: 'property', lang: 'en', description: 'We rent out flats; the wrong scenario case.', expect: expectLease },
  { id: 'broken', industry: 'property', lang: 'en', description: 'The model answers this broken case badly.', expect: expectLease },
];

let t: TestDatabase;
let platform: Platform;

beforeAll(async () => {
  t = await createTestDatabase();
  platform = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    aiModel: model,
    commands: (services) => [...composerCommands(services), ...assistantCommands({ ...services, threads: services.assistantThreads })],
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-evals-test-${randomBytes(6).toString('hex')}`,
    },
  });
});
afterAll(async () => {
  await platform.close();
  await t.drop();
});

describe('composer eval harness', () => {
  it('runs each case in its own workspace and scores how far it got', async () => {
    const seen: string[] = [];
    const results = await runAll(platform, cases, { concurrency: 2, onResult: (r) => seen.push(r.id) });
    expect(seen.sort()).toEqual(['broken', 'good', 'wrong']);
    const [good, wrong, broken] = results;

    expect(good).toMatchObject({ id: 'good', reached: 'build', built: true, previewPassed: true, questions: 1, problems: [] });
    expect(good?.design?.concepts).toEqual({ expected: 3, found: 2, missing: ['unit'] });
    expect(good?.design?.flowsExpected.found).toBe(1);
    expect(good?.scenarios.failed).toBe(0);
    expect(good?.scenarios.passed).toBeGreaterThan(3);
    expect(good?.tokens).toEqual({ input: 200, output: 80, calls: 2 });

    expect(wrong).toMatchObject({ reached: 'preview', built: false, previewPassed: false });
    expect(wrong?.scenarios.failedNames).toEqual(['Expects the wrong name']);
    expect(wrong?.scenarios.failures).toEqual([
      { name: 'Expects the wrong name', origin: 'blueprint', step: 1, message: expect.stringContaining('Y') as string },
    ]);

    // The gateway asks three times, then the draft fails.
    expect(broken).toMatchObject({ reached: 'interview', built: false, error: { stage: 'draft', code: 'UPSTREAM_FAILED' } });
    expect(broken?.tokens.calls).toBe(4);

    expect(summarize(results)).toMatchObject({ cases: 3, buildRate: 0.3333, failedAt: { draft: 1 } });
  });

  it('also asks the assistant and an AI step what a person would', async () => {
    const results = await everyday(platform, undefined);
    expect(results.filter((x) => !x.ok)).toEqual([]);
    expect(results).toHaveLength(4);
  });

  it('can stop before building', async () => {
    const [r] = await runAll(platform, [cases[0] as EvalCase], { build: false });
    expect(r).toMatchObject({ reached: 'preview', previewPassed: true, built: false });
  });
});

describe('with a model set up like a person sets it up', () => {
  let server: Server;
  let configured: Platform;
  let own: TestDatabase;
  const keys: string[] = [];

  beforeAll(async () => {
    // An OpenAI-compatible server on this machine, standing in for the provider.
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        keys.push(req.headers.authorization ?? '');
        const call = JSON.parse(body) as { response_format: { json_schema: { name: string } }; messages: { content: string }[] };
        void model({
          model: 'm',
          system: '',
          messages: call.messages.map((m) => ({ role: 'user' as const, content: m.content })),
          schemaName: call.response_format.json_schema.name,
          jsonSchema: {},
          maxTokens: 1,
        }).then((a) => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify(a.json) } }],
              usage: { prompt_tokens: 7, completion_tokens: 3 },
            }),
          );
        });
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    own = await createTestDatabase();
    configured = await createPlatform({
      schema: { ownerUrl: own.urls.ownerUrl },
      systemUrl: own.urls.systemUrl,
      appUrl: own.urls.appUrl,
      registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
      secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
      commands: (services) => composerCommands(services),
      allowPrivateNetworks: true,
      openFga: {
        apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
        storeName: `ew-evals-test-${randomBytes(6).toString('hex')}`,
      },
    });
  });
  afterAll(async () => {
    await configured.close();
    await own.drop();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });

  it('keeps the key in a connection and calls the provider, several workspaces at once', async () => {
    const { port } = server.address() as AddressInfo;
    const many = [0, 1, 2, 3].map((i) => ({ ...(cases[0] as EvalCase), id: `good-${String(i)}` }));
    const results = await runAll(configured, many, {
      concurrency: 4,
      model: { provider: 'openai', model: 'local-1', baseUrl: `http://127.0.0.1:${String(port)}/v1`, apiKey: 'eval-key' },
    });
    expect(results.map((r) => r.built)).toEqual([true, true, true, true]);
    expect(results[0]?.tokens).toEqual({ input: 14, output: 6, calls: 2 });
    expect(new Set(keys)).toEqual(new Set(['Bearer eval-key']));
  }, 60_000);
});
