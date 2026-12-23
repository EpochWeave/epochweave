/**
 * Connections end to end: managed only by roles that may, used by workflow steps (web API with an
 * idempotency key, email) and by plugins that declared network access. Local servers stand in
 * for the outside world (the development switch allows private addresses here).
 */
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { SMTPServer } from 'smtp-server';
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
let web: http.Server;
let smtp: SMTPServer;
const requests: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
const mails: string[] = [];

const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = (who: string, command: string, input: unknown): Promise<unknown> => p.bus.execute(ctxOf(who), command, input);
async function code(x: Promise<unknown>): Promise<string> {
  try {
    await x;
    return 'OK';
  } catch (e) {
    return (e as { code?: string }).code ?? 'ERR';
  }
}
const def = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
async function runWorkflow(
  workflow: string,
): Promise<{ status: string; error?: { code: string }; steps: { path: string; output: unknown }[] }> {
  const { runId } = (await run(owner, 'workflows.start', { workflow })) as { runId: string };
  await p.workflows.tick();
  return (await run(owner, 'workflows.run', { runId })) as {
    status: string;
    error?: { code: string };
    steps: { path: string; output: unknown }[];
  };
}

beforeAll(async () => {
  web = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      if (req.url?.startsWith('/api/fail')) res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"boom"}');
      else
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ orderId: 'ORD-9', auth: req.headers.authorization ?? null }));
    });
  });
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
  smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onData: (stream, _s, cb) => {
      let data = '';
      stream.on('data', (c: Buffer) => (data += c.toString()));
      stream.on('end', () => {
        mails.push(data);
        cb();
      });
    },
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));

  t = await createTestDatabase();
  const o = t.db.owner.options as { connectionString: string };
  const a = t.db.app.options as { connectionString: string };
  p = await createPlatform({
    ownerUrl: o.connectionString,
    appUrl: a.connectionString,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-conn-test-${randomBytes(6).toString('hex')}`,
    },
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    allowPrivateNetworks: true,
  });
  const s = await p.identity.signUp({ email: 'owner@conn.test', password: PASS, displayName: 'Owner', workspaceName: 'Conn' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();

  const webPort = (web.address() as AddressInfo).port;
  const smtpPort = (smtp.server.address() as AddressInfo).port;
  await run(owner, 'connections.define', {
    connection: {
      key: 'shop',
      kind: 'http',
      name: 'Shop',
      config: { baseUrl: `http://127.0.0.1:${webPort}/api`, auth: { scheme: 'bearer' } },
      secrets: { token: 'tok-9' },
    },
  });
  await run(owner, 'connections.define', {
    connection: { key: 'mail', kind: 'smtp', name: 'Mail', config: { host: '127.0.0.1', port: smtpPort, from: 'bot@acme.test' } },
  });
  await run(owner, 'metadata.apply', {
    expectedVersion: 0,
    changeSet: {
      title: 'Orders',
      source: 'user',
      ops: [
        { op: 'installModule', module: 'fixture-wasm', version: '1.0.0' },
        def('workflow:custom.order', 'workflow', {
          name: 'Place an order',
          trigger: { type: 'manual' },
          steps: [
            {
              id: 'order',
              type: 'httpRequest',
              connection: 'shop',
              method: 'POST',
              path: '/orders',
              body: { ref: 'R-1', at: { $formula: 'TEXT(today)' } },
              outputs: { orderId: 'text' },
            },
            {
              id: 'tell',
              type: 'sendEmail',
              connection: 'mail',
              to: 'ada@client.test',
              subject: { $formula: '"Order " & order.orderId' },
              text: 'It is on its way.',
            },
          ],
        }),
        def('workflow:custom.tolerant', 'workflow', {
          name: 'Tolerant',
          trigger: { type: 'manual' },
          steps: [{ id: 'call', type: 'httpRequest', connection: 'shop', method: 'GET', path: '/fail', failOnError: false }],
        }),
        def('workflow:custom.strict', 'workflow', {
          name: 'Strict',
          trigger: { type: 'manual' },
          steps: [{ id: 'call', type: 'httpRequest', connection: 'shop', method: 'GET', path: '/fail' }],
        }),
        def('workflow:custom.plugin', 'workflow', {
          name: 'Plugin calls',
          trigger: { type: 'manual' },
          steps: [
            {
              id: 'allowed',
              type: 'extension',
              extension: 'fixture-wasm.fetch',
              input: { connection: 'shop', method: 'GET', path: '/ping' },
            },
            {
              id: 'denied',
              type: 'extension',
              extension: 'fixture-wasm.fetchDenied',
              input: { connection: 'shop', method: 'GET', path: '/ping' },
            },
          ],
        }),
      ],
    },
  });
});
afterAll(async () => {
  web.close();
  smtp.close();
  await p.close();
  await t.drop();
});

describe('connections', () => {
  it('are managed only by roles that may, and never show their secrets', async () => {
    const list = (await run(owner, 'connections.list', {})) as { key: string; secretsSet: string[] }[];
    expect(list.map((c) => [c.key, c.secretsSet])).toEqual([
      ['mail', []],
      ['shop', ['token']],
    ]);
    expect(JSON.stringify(list)).not.toContain('tok-9');
    const inv = (await run(owner, 'members.invite', { email: 'm@conn.test', role: 'member' })) as { token: string };
    const m = await p.identity.signUp({ email: 'm@conn.test', password: PASS, displayName: 'M', workspaceName: 'M' });
    await p.identity.acceptInvitation(inv.token, m.session.user);
    await p.access.flush();
    expect(await code(run(m.session.user.id, 'connections.list', {}))).toBe('FORBIDDEN');
  });

  it('workflows call a web API (with an idempotency key) and send email with its answer', async () => {
    const r = await runWorkflow('workflow:custom.order');
    expect(r.status).toBe('completed');
    const out = Object.fromEntries(r.steps.map((s) => [s.path, s.output]));
    expect(out['order']).toEqual({ status: '200', ok: true, orderId: 'ORD-9' });
    const call = requests.find((x) => x.url === '/api/orders');
    expect(call?.headers.authorization).toBe('Bearer tok-9');
    expect(call?.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(call?.body ?? '{}')).toMatchObject({ ref: 'R-1' });
    expect(mails.at(-1)).toContain('Subject: Order ORD-9');
  });

  it('an error answer fails the run unless the step says to carry on', async () => {
    expect(await runWorkflow('workflow:custom.strict')).toMatchObject({ status: 'failed', error: { code: 'UPSTREAM_FAILED' } });
    const tolerant = await runWorkflow('workflow:custom.tolerant');
    expect(tolerant.status).toBe('completed');
    expect(tolerant.steps.find((s) => s.path === 'call')?.output).toMatchObject({ status: '500', ok: false });
  });

  it('plugins call connections only when they declared network access', async () => {
    const r = await runWorkflow('workflow:custom.plugin');
    expect(r.status).toBe('completed');
    const out = Object.fromEntries(r.steps.map((s) => [s.path, s.output]));
    expect(out['allowed']).toMatchObject({ ok: { status: 200, ok: true, body: { auth: 'Bearer tok-9' } } });
    expect(out['denied']).toEqual({ error: 'this extension did not declare network access' });
  });
});
