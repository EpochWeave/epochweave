/**
 * Connectors end to end against a local fake service: workspace connectors, connection checks,
 * token exchange, OAuth with PKCE and refresh, actions with permissions and pages, poll and
 * webhook triggers. Local addresses need the development switch, as in the connections tests.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '@ew/platform/tenancy';
import type { ConnectorDefinitionInput } from '@ew/shared/contracts';
import {
  checkConnectorDefinition,
  CONNECTIONS_MIGRATIONS,
  ConnectorRuntime,
  ConnectorStore,
  Connections,
  folderConnectors,
  type Connection,
} from '../../src';
import { PAYMENTS } from '../unit/connector-definition.test';

const T = '00000000-0000-7000-8000-0000000000d1';
const person = { type: 'user' as const, id: '00000000-0000-7000-8000-0000000000d2' };
const other = { type: 'user' as const, id: '00000000-0000-7000-8000-0000000000d3' };
let t: TestDatabase;
let server: http.Server;
let base = '';
let now = new Date('2026-12-26T08:00:00Z');
const clock = { now: () => now };
const box = new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1');
let connections: Connections;
let store: ConnectorStore;
let runtime: ConnectorRuntime;

/** What the fake service saw and how it behaves. */
const fake = {
  tokens: 0,
  revoke: false,
  pushes: [] as { auth: string | undefined; idem: string | undefined; body: Record<string, unknown> }[],
  challenge: '',
  oauthRefreshes: 0,
  access: 'acc-1',
};

const LOCAL_PAYMENTS: ConnectorDefinitionInput = {
  ...PAYMENTS,
  key: 'local-pay',
  environments: [{ key: 'sandbox', name: 'Sandbox', baseUrl: '{{fields.server}}' }],
  fields: [{ key: 'server', label: 'Server', type: 'text', required: true }, ...(PAYMENTS.fields ?? [])],
  triggers: [
    ...(PAYMENTS.triggers ?? []),
    {
      key: 'event',
      name: 'Signed event',
      kind: 'webhook',
      idPath: 'id',
      event: { path: 'type', equals: ['payment.done'] },
      signature: {
        header: 'x-sig',
        algorithm: 'hmacSha256',
        secret: '{{fields.passkey}}',
        encoding: 'hex',
        prefix: 'sha256=',
        signed: '{{headers["x-ts"]}}.{{body}}',
        timestampHeader: 'x-ts',
      },
      respond: { when: { path: 'type', equals: 'url_verification' }, body: { challenge: '{{body.challenge}}' } },
      output: [{ key: 'amount', label: 'Amount', type: 'number', path: 'data.amount' }],
    },
  ],
};

const TASKS: ConnectorDefinitionInput = {
  schema: 1,
  key: 'local-tasks',
  version: '1.0.0',
  name: 'Local tasks',
  summary: 'A task tool that signs in with OAuth',
  baseUrl: '{{fields.server}}',
  fields: [{ key: 'server', label: 'Server', type: 'text', required: true }],
  auth: {
    type: 'oauth2',
    grant: 'authorizationCode',
    authorizeUrl: '{{fields.server}}/authorize',
    tokenUrl: '{{fields.server}}/token',
    authorizeParams: { access_type: 'offline' },
  },
  permissions: [
    { key: 'read', label: 'See tasks', scopes: ['tasks.read'], required: true },
    { key: 'write', label: 'Change tasks', scopes: ['tasks.write'] },
  ],
  actions: [
    {
      key: 'me',
      name: 'Who am I',
      kind: 'read',
      request: { method: 'GET', path: '/me' },
      output: { fields: [{ key: 'name', label: 'Name' }] },
    },
    {
      key: 'remove',
      name: 'Delete a task',
      kind: 'write',
      destructive: true,
      permission: 'write',
      input: [{ key: 'id', label: 'Task', required: true }],
      request: { method: 'DELETE', path: '/tasks/{{urlencode(input.id)}}' },
    },
  ],
};

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return `${(e as { code?: string }).code ?? 'ERR'}: ${(e as Error).message}`;
  }
}

const json = (res: http.ServerResponse, status: number, body: unknown): true => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  return true;
};

beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate([...PLATFORM_MIGRATIONS, ...CONNECTIONS_MIGRATIONS]);
  await t.db.provisionTenant(T, 'Connectors');
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const auth = req.headers.authorization;
      if (url.pathname === '/oauth/generate') {
        if (auth !== `Basic ${Buffer.from('ck:cs').toString('base64')}`) return json(res, 400, { errorMessage: 'Invalid credentials' });
        fake.tokens++;
        return json(res, 200, { access_token: `tok-${String(fake.tokens)}`, expires_in: '3599' });
      }
      if (url.pathname === '/stk/push') {
        if (fake.revoke) {
          fake.revoke = false;
          return json(res, 401, { errorMessage: 'Invalid Access Token' });
        }
        if (auth !== `Bearer tok-${String(fake.tokens)}`) return json(res, 401, { errorMessage: 'Invalid Access Token' });
        fake.pushes.push({
          auth,
          idem: req.headers['idempotency-key'] as string | undefined,
          body: JSON.parse(raw) as Record<string, unknown>,
        });
        return json(res, 200, { CheckoutRequestID: `ws_${String(fake.pushes.length)}`, ResponseCode: '0' });
      }
      if (url.pathname === '/payments') {
        const cursor = url.searchParams.get('cursor');
        const page = cursor === null ? 0 : Number(cursor);
        return json(res, 200, { data: [{ id: `p${String(page)}`, amount: page * 10 }], ...(page < 5 ? { next: String(page + 1) } : {}) });
      }
      if (url.pathname === '/token') {
        const form = new URLSearchParams(raw);
        if (form.get('client_id') !== 'app-1' || form.get('client_secret') !== 'app-secret')
          return json(res, 401, { error: 'invalid_client' });
        if (form.get('grant_type') === 'authorization_code') {
          const verifier = form.get('code_verifier') ?? '';
          if (form.get('code') !== 'good-code' || createHash('sha256').update(verifier).digest('base64url') !== fake.challenge)
            return json(res, 400, { error: 'invalid_grant' });
          return json(res, 200, { access_token: fake.access, refresh_token: 'ref-1', expires_in: 3600, scope: 'tasks.read tasks.write' });
        }
        if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === 'ref-1') {
          fake.oauthRefreshes++;
          fake.access = `acc-${String(fake.oauthRefreshes + 1)}`;
          return json(res, 200, { access_token: fake.access, expires_in: 3600 });
        }
        return json(res, 400, { error: 'invalid_grant' });
      }
      if (url.pathname === '/me')
        return auth === `Bearer ${fake.access}` ? json(res, 200, { name: 'Wanjiru', extra: 1 }) : json(res, 401, { error: 'expired' });
      if (url.pathname.startsWith('/tasks/')) return json(res, 200, { deleted: decodeURIComponent(url.pathname.slice(7)) });
      json(res, 404, { message: 'Not here' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  connections = new Connections(t.db, box, { allowPrivateNetworks: true, clock });
  store = new ConnectorStore(t.db, folderConnectors([]), () => Promise.resolve(false), clock);
  runtime = new ConnectorRuntime(t.db, connections, store, {
    allowPrivateNetworks: true,
    clock,
    redirectUri: 'https://app.test/oauth/callback',
  });
  await store.save(T, LOCAL_PAYMENTS, person);
  await store.save(T, TASKS, person);
});
afterAll(async () => {
  server.close();
  await t.drop();
});

const define = async (input: Record<string, unknown>, existing?: Connection): Promise<Connection> =>
  connections.define(T, (await runtime.checkConnection(T, input, existing)) as never, person, existing?.version);

describe('workspace connectors', () => {
  it('saves with versions, refuses platform keys and problems, and lists platform connectors first', async () => {
    const platformDef = { ...TASKS, key: 'platform-one' };
    const checked = checkConnectorDefinition(platformDef).definition;
    if (!checked) throw new Error('fixture does not check');
    const withPlatform = new ConnectorStore(t.db, folderConnectors([checked]), () => Promise.resolve(true), clock);
    expect(await code(withPlatform.save(T, platformDef, person))).toMatch(/CONFLICT: platform-one is a published connector/);
    const list = await withPlatform.list(T);
    expect(list.map((c) => [c.source, c.definition.key, c.platformApp])).toEqual([
      ['platform', 'platform-one', true],
      ['workspace', 'local-pay', false],
      ['workspace', 'local-tasks', false],
    ]);
    const cur = await store.get(T, 'workspace', 'local-tasks');
    expect(await code(store.save(T, { ...TASKS, summary: 'changed' }, person))).toMatch(/CONFLICT: local-tasks changed/);
    const saved = await store.save(T, { ...TASKS, summary: 'changed' }, person, cur.version);
    expect(saved.version).toBe(2);
    expect(await code(store.save(T, { ...TASKS, key: 'broken', baseUrl: 'http://plain.test' }, person))).toMatch(
      /VALIDATION_FAILED: The connector has 1 problem/,
    );
  });
});

describe('connecting', () => {
  it('checks fields, secrets, environments and permissions, and adds required permissions', async () => {
    const bad = await code(
      runtime.checkConnection(T, {
        key: 'pay',
        kind: 'connector',
        name: 'Till',
        config: { connector: 'local-pay', source: 'workspace', fields: { consumerKey: 'ck', nope: 'x' }, permissions: ['refund'] },
        secrets: { consumerKey: 'not-a-secret' },
      }),
    );
    expect(bad).toContain('Choose an environment: Sandbox');
    expect(bad).toContain('consumerKey is not a secret of Test payments');
    expect(bad).toContain('Test payments has no field nope');
    expect(bad).toContain('Server is required');
    expect(bad).toContain('Consumer secret is required');
    expect(bad).toContain('Test payments has no permission refund');
    const c = await define({
      key: 'pay',
      kind: 'connector',
      name: 'Till 174379',
      config: {
        connector: 'local-pay',
        source: 'workspace',
        environment: 'sandbox',
        fields: { server: base, consumerKey: 'ck', shortcode: '174379' },
        permissions: [],
      },
      secrets: { consumerSecret: 'cs', passkey: 'pk' },
    });
    expect(c.config).toMatchObject({ permissions: ['collect'] });
    expect(c.secretsSet).toEqual(['consumerSecret', 'passkey']);
    expect(JSON.stringify(await connections.list(T))).not.toMatch(/"cs"|"pk"/);
  });

  it('gets a token once, reuses it, renews it when it expires and after a 401, and signs the body', async () => {
    const first = await runtime.run(T, 'pay', 'push', { phone: '254700000001', amount: '100' }, { idempotencyKey: 'run-1/step' });
    expect(first).toEqual({ ok: true, status: 200, data: { requestId: 'ws_1' } });
    expect(fake.tokens).toBe(1);
    const sent = fake.pushes[0];
    expect(sent?.idem).toBe('run-1/step');
    expect(sent?.body).toMatchObject({
      BusinessShortCode: '174379',
      Timestamp: '20261226110000',
      Amount: 100,
      AccountReference: 'Invoice',
    });
    expect(sent?.body['Password']).toBe(Buffer.from('174379pk20261226110000').toString('base64'));
    await runtime.run(T, 'pay', 'push', { phone: '2547', amount: 1 });
    expect(fake.tokens).toBe(1);
    now = new Date(now.getTime() + 3600_000);
    await runtime.run(T, 'pay', 'push', { phone: '2547', amount: 1 });
    expect(fake.tokens).toBe(2);
    fake.revoke = true;
    expect((await runtime.run(T, 'pay', 'push', { phone: '2547', amount: 1 })).ok).toBe(true);
    expect(fake.tokens).toBe(3);
    expect(await runtime.test(T, 'pay')).toEqual({ ok: true, detail: 'Test payments gave a token' });
  });

  it('refuses actions outside the chosen permissions, bad input and writes on read-only runs', async () => {
    expect(await code(runtime.run(T, 'pay', 'payments', {}))).toMatch(/FORBIDDEN: Till 174379 was connected without "Check payments"/);
    expect(await code(runtime.run(T, 'pay', 'push', { amount: 'lots' }))).toMatch(
      /VALIDATION_FAILED: Phone is required; Amount must be a whole number/,
    );
    expect(await code(runtime.run(T, 'pay', 'push', { phone: '1', amount: 1 }, { readOnly: true }))).toMatch(
      /FORBIDDEN: Ask a customer to pay changes data/,
    );
    expect(await code(runtime.run(T, 'pay', 'nothing', {}))).toMatch(/NOT_FOUND/);
  });

  it('follows pages up to the limit once the permission is given, and drops tokens when sign-in settings change', async () => {
    const cur = (await connections.list(T)).find((c) => c.key === 'pay');
    if (!cur) throw new Error('no connection');
    const c = await define(
      { key: 'pay', kind: 'connector', name: cur.name, config: { ...(cur.config as object), permissions: ['collect', 'status'] } },
      cur,
    );
    expect(c.config).toMatchObject({ permissions: ['collect', 'status'] });
    const r = await runtime.run(T, 'pay', 'payments', {});
    expect(r).toMatchObject({ ok: true, data: [{ id: 'p0' }, { id: 'p1' }, { id: 'p2' }] });
    // The permission change cleared the cached token, so a new one was fetched.
    expect(fake.tokens).toBe(4);
  });

  it('describes actions and lists what each connection can do', async () => {
    expect(await runtime.describe(T, 'pay', 'push', { phone: '1', amount: 1 })).toEqual({
      title: 'Test payments: Ask a customer to pay (Till 174379)',
      destructive: false,
      kind: 'write',
    });
    expect(await code(runtime.describe(T, 'pay', 'push', {}))).toMatch(/VALIDATION_FAILED/);
    const [a] = await runtime.abilities(T, 'pay');
    expect(a?.actions.map((x) => x.key)).toEqual(['push', 'payments']);
    expect(a?.triggers.map((x) => [x.key, x.kind])).toEqual([
      ['newPayment', 'poll'],
      ['paid', 'webhook'],
      ['event', 'webhook'],
    ]);
  });
});

describe('OAuth sign-in', () => {
  it('needs the workspace app, then signs in with PKCE and a one-time state bound to the person', async () => {
    const input = {
      key: 'tasks',
      kind: 'connector',
      name: 'Team tasks',
      config: { connector: 'local-tasks', source: 'workspace', fields: { server: base }, permissions: ['write'] },
    };
    expect(await code(runtime.checkConnection(T, input))).toMatch(/Client ID is required; Client secret is required/);
    const c = await define({
      ...input,
      config: { ...input.config, fields: { server: base, clientId: 'app-1' } },
      secrets: { clientSecret: 'app-secret' },
    });
    expect(c.config).toMatchObject({ ownApp: true, permissions: ['write', 'read'] });
    expect(await code(runtime.run(T, 'tasks', 'me', {}))).toMatch(/NOT_CONFIGURED: Sign in to Local tasks first/);
    const { url } = await runtime.startSignIn(T, 'tasks', person);
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe(`${base}/authorize`);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'app-1',
      redirect_uri: 'https://app.test/oauth/callback',
      scope: 'tasks.read tasks.write',
      code_challenge_method: 'S256',
      access_type: 'offline',
    });
    fake.challenge = u.searchParams.get('code_challenge') ?? '';
    const state = u.searchParams.get('state') ?? '';
    expect(state.startsWith(`${T}.`)).toBe(true);
    expect(await code(runtime.finishSignIn(T, state, 'good-code', other))).toMatch(/FORBIDDEN/);
    // The failed attempt used the state up.
    expect(await code(runtime.finishSignIn(T, state, 'good-code', person))).toMatch(/FORBIDDEN/);
    const again = new URL((await runtime.startSignIn(T, 'tasks', person)).url);
    fake.challenge = again.searchParams.get('code_challenge') ?? '';
    expect(await runtime.finishSignIn(T, again.searchParams.get('state') ?? '', 'good-code', person)).toEqual({ connection: 'tasks' });
    const listed = (await connections.list(T)).find((x) => x.key === 'tasks');
    expect(listed?.signIn).toMatchObject({ by: person.id, scope: 'tasks.read tasks.write' });
    expect(JSON.stringify(listed)).not.toContain('acc-1');
    expect(await runtime.run(T, 'tasks', 'me', {})).toEqual({ ok: true, status: 200, data: { name: 'Wanjiru' } });
  });

  it('refreshes an expired token, and once more after a 401', async () => {
    now = new Date(now.getTime() + 2 * 3600_000);
    expect((await runtime.run(T, 'tasks', 'me', {})).ok).toBe(true);
    expect(fake.oauthRefreshes).toBe(1);
    fake.access = 'rotated-elsewhere';
    expect((await runtime.run(T, 'tasks', 'me', {})).ok).toBe(true);
    expect(fake.oauthRefreshes).toBe(2);
    expect((await connections.list(T)).find((x) => x.key === 'tasks')?.signIn?.signedInAt).toBeDefined();
    expect(await runtime.describe(T, 'tasks', 'remove', { id: 'a/b' })).toMatchObject({ destructive: true });
    expect(await runtime.run(T, 'tasks', 'remove', { id: 'a/b' })).toMatchObject({ ok: true, data: { deleted: 'a/b' } });
    await runtime.signOut(T, 'tasks');
    expect(await code(runtime.run(T, 'tasks', 'me', {}))).toMatch(/Sign in to Local tasks first/);
  });
});

describe('triggers', () => {
  it('polls items with ids and declared fields', async () => {
    const items = await runtime.poll(T, 'pay', 'newPayment', {}, { lastPolledAt: '2026-12-26T00:00:00Z' });
    expect(items).toEqual([{ id: 'p0', payload: { amount: 0 } }]);
    expect(await runtime.pollInterval(T, 'pay', 'newPayment')).toBe(5);
    expect(await runtime.pollInterval(T, 'pay', 'paid')).toBeUndefined();
  });

  it('checks webhook signatures, answers challenges and keeps only declared events', async () => {
    const ts = String(Math.floor(now.getTime() / 1000));
    const send = (body: unknown, sig?: string) => {
      const raw = JSON.stringify(body);
      return runtime.webhook(T, 'pay', 'event', {
        headers: {
          'x-ts': ts,
          'x-sig': sig ?? `sha256=${createHmac('sha256', 'pk').update(`${ts}.${raw}`).digest('hex')}`,
          'content-type': 'application/json',
        },
        body: raw,
      });
    };
    expect(await code(send({ type: 'payment.done' }, 'sha256=00'))).toMatch(/UNAUTHENTICATED/);
    expect(await send({ type: 'url_verification', challenge: 'abc' })).toEqual({ respond: { challenge: 'abc' } });
    expect(await send({ type: 'other', id: 'e1' })).toEqual({ items: [] });
    expect(await send({ type: 'payment.done', id: 'e2', data: { amount: 70 } })).toEqual({
      items: [{ id: 'e2', payload: { amount: 70 } }],
    });
    const unsigned = await runtime.webhook(T, 'pay', 'paid', {
      headers: {},
      body: JSON.stringify({ Body: { stkCallback: { CheckoutRequestID: 'ws_1', ResultCode: 0 } } }),
    });
    expect(unsigned).toEqual({ items: [{ id: 'ws_1', payload: { resultCode: 0 } }] });
  });

  it('keeps each workspace to its own connectors, connections and sign-ins', async () => {
    const T2 = '00000000-0000-7000-8000-0000000000d9';
    await t.db.provisionTenant(T2, 'Other');
    expect(await store.list(T2)).toEqual([]);
    expect(await connections.list(T2)).toEqual([]);
    await runtime.startSignIn(T, 'tasks', person).catch(() => undefined);
    const seen = await t.db.tx(T2, async (q) => ({
      connectors: (await q.selectFrom('ew.connectors').select('key').execute()).length,
      signIns: (await q.selectFrom('ew.connection_sign_ins').select('state_hash').execute()).length,
      connections: (await q.selectFrom('ew.connections').select('key').execute()).length,
    }));
    expect(seen).toEqual({ connectors: 0, signIns: 0, connections: 0 });
    expect(await code(runtime.run(T2, 'pay', 'push', { phone: '1', amount: 1 }))).toMatch(/NOT_FOUND/);
  });

  it('refuses to remove a connector that a connection uses', async () => {
    expect(await code(store.remove(T, 'local-pay'))).toMatch(/CONFLICT: Connections use local-pay: Till 174379/);
  });
});
