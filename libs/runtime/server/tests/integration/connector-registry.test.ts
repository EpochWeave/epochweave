/**
 * The connector registry through the console (ADR 0039): staff drafts, imports and connector
 * files; tests against a local service; publishing only after a passing test of that exact
 * version; developers' signed uploads waiting for review; OAuth apps sealed; workspaces seeing
 * only what was published, staying on their version until they upgrade; and the switch that
 * keeps workspaces from writing their own connectors.
 */
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { SecretBox } from '@ew/platform/secrets';
import type { StaffActor } from '@ew/platform/staff';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { generateSigningKey, packConnector, signPackage } from '@ew/runtime/module-host';
import type { ConnectorDefinitionInput } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';
import { TestStaff } from './staff-helpers';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-26T08:00:00Z'));
const registryKey = generateSigningKey();
const devKey = generateSigningKey();
let t: TestDatabase;
let p: Platform;
let staff: TestStaff;
let owner: StaffActor;
let reviewer: StaffActor;
let support: StaffActor;
let shop: { tenant: string; owner: string };
let dev: string;
let devTenant: string;
let devToken = '';
let server: http.Server;
let base = '';
const sent: { auth: string | undefined; body: string; path: string | undefined }[] = [];

const ctx = (tenantId: string, id: string): CommandContext => ({
  tenantId,
  actor: { type: 'user', id },
  access: p.access.for(tenantId, { type: 'user', id }),
});
const run = <T = unknown>(command: string, input: unknown = {}): Promise<T> =>
  p.bus.execute(ctx(shop.tenant, shop.owner), command, input) as Promise<T>;
async function code(x: Promise<unknown>): Promise<string> {
  try {
    await x;
    return 'OK';
  } catch (e) {
    return `${(e as { code?: string }).code ?? 'ERR'}: ${(e as Error).message}`;
  }
}

const SMS = (version: string, extra: Partial<ConnectorDefinitionInput> = {}): ConnectorDefinitionInput => ({
  schema: 1,
  key: 'local-sms',
  version,
  name: 'Local SMS',
  summary: 'Text messages to phones',
  category: 'messaging',
  baseUrl: '{{fields.server}}',
  fields: [
    { key: 'server', label: 'Server', required: true },
    { key: 'apiKey', label: 'API key', type: 'secret', required: true },
  ],
  auth: { type: 'apiKey', in: 'header', name: 'X-Api-Key', value: '{{fields.apiKey}}' },
  actions: [
    {
      key: 'send',
      name: 'Send a text',
      kind: 'write',
      input: [
        { key: 'to', label: 'To', required: true },
        { key: 'text', label: 'Text', required: true },
      ],
      request: { method: 'POST', path: '/sms', body: { to: '{{input.to}}', text: '{{input.text}}' } },
      output: { fields: [{ key: 'id', label: 'Id' }] },
    },
  ],
  test: { request: { method: 'GET', path: '/me' } },
  ...extra,
});

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      const auth = req.headers['x-api-key'] as string | undefined;
      if (auth !== 'live-key') {
        res.writeHead(401, { 'content-type': 'application/json' }).end('{"message":"Bad key"}');
        return;
      }
      sent.push({ auth, body, path: req.url });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: `m${String(sent.length)}`, ok: true }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  t = await createTestDatabase();
  const o = t.db.owner.options as { connectionString: string };
  const a = t.db.app.options as { connectionString: string };
  p = await createPlatform({
    ownerUrl: o.connectionString,
    appUrl: a.connectionString,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-conreg-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
    registrySigningKey: registryKey.privateKey,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    allowPrivateNetworks: true,
  });
  staff = new TestStaff(p, clock);
  owner = await staff.owner();
  reviewer = await staff.invite(owner, 'reviewer@epochweave.test', ['reviewer']);
  support = await staff.invite(owner, 'support@epochweave.test', ['support']);
  const d = await p.identity.signUp({ email: 'dev@acme.test', password: PASS, displayName: 'Dev', workspaceName: 'Acme' });
  dev = d.session.user.id;
  devTenant = d.tenantId;
  const s = await p.identity.signUp({ email: 'owner@shop.test', password: PASS, displayName: 'Shop owner', workspaceName: 'Shop' });
  shop = { tenant: s.tenantId, owner: s.session.user.id };
  await p.access.flush();
}, 180_000);
afterAll(async () => {
  server.close();
  await p.close();
  await t.drop();
});

describe('connectors in the console', () => {
  it('only staff who manage connectors write them; drafts are checked and logged', async () => {
    expect(await code(p.consoleConnectors.saveDraft(support, SMS('1.0.0'), 'Adding SMS'))).toMatch(/^FORBIDDEN/);
    expect(await code(p.consoleConnectors.saveDraft(reviewer, SMS('1.0.0'), 'no'))).toMatch(/^VALIDATION_FAILED: Give a reason/);
    expect(await code(p.consoleConnectors.saveDraft(reviewer, { ...SMS('1.0.0'), baseUrl: 'http://x.test' }, 'Adding SMS'))).toMatch(
      /^VALIDATION_FAILED/,
    );
    const draft = await p.consoleConnectors.saveDraft(reviewer, SMS('1.0.0'), 'Adding SMS for clients');
    expect(draft).toMatchObject({ key: 'local-sms', version: '1.0.0', status: 'draft', publisher: 'EpochWeave', test: null });
    expect((await p.console.log(owner, { action: 'connector.draft' }))[0]).toMatchObject({
      staffName: 'reviewer',
      reason: 'Adding SMS for clients',
    });
    const [listed] = await p.consoleConnectors.list(reviewer);
    expect(listed).toMatchObject({ key: 'local-sms', official: true, published: null, newest: { version: '1.0.0', status: 'draft' } });
    // Not offered to workspaces yet.
    expect(await run('connectors.catalog', { brief: true })).toEqual([]);
  });

  it('reads API descriptions and connector files into drafts', async () => {
    const imported = await p.consoleConnectors.import(reviewer, {
      text: JSON.stringify({
        openapi: '3.0.0',
        info: { title: 'Notes' },
        servers: [{ url: 'https://notes.test' }],
        paths: { '/notes': { get: { operationId: 'list', responses: {} } } },
      }),
    });
    expect(imported.definition).toMatchObject({ key: 'notes', baseUrl: 'https://notes.test' });
    const signed = signPackage(packConnector(SMS('9.9.9', { key: 'from-file' })), 'publisher', devKey.privateKey);
    expect(p.consoleConnectors.readFile(reviewer, JSON.stringify(signed))).toMatchObject({ key: 'from-file', version: '9.9.9' });
    expect(p.consoleConnectors.readFile(reviewer, JSON.stringify(SMS('1.0.0')))).toMatchObject({ key: 'local-sms' });
    expect(() => p.consoleConnectors.readFile(reviewer, 'not json')).toThrow(/not JSON/);
  });

  it('publishes only after a passing test of that exact version, and the test keeps nothing it was given', async () => {
    expect(await code(p.consoleConnectors.publish(reviewer, 'local-sms', '1.0.0', 'Ready for clients'))).toMatch(
      /Test local-sms 1.0.0 and see it pass/,
    );
    const failed = await p.consoleConnectors.test(
      reviewer,
      'local-sms',
      '1.0.0',
      { fields: { server: base }, secrets: { apiKey: 'wrong' } },
      { kind: 'test' },
    );
    expect(failed).toEqual({ ok: false, detail: 'Local SMS answered 401: Bad key' });
    expect(await code(p.consoleConnectors.publish(reviewer, 'local-sms', '1.0.0', 'Ready for clients'))).toMatch(/see it pass/);
    const passed = await p.consoleConnectors.test(
      reviewer,
      'local-sms',
      '1.0.0',
      { fields: { server: base }, secrets: { apiKey: 'live-key' } },
      { kind: 'action', action: 'send', input: { to: '+254700000001', text: 'Test from the console' } },
    );
    expect(passed).toMatchObject({ ok: true, status: 200, data: { id: 'm1' } });
    const [v] = (await p.consoleConnectors.connector(reviewer, 'local-sms')).versions;
    expect(v?.test).toMatchObject({ ok: true, by: 'reviewer', current: true });
    expect(JSON.stringify(v)).not.toContain('live-key');
    expect(JSON.stringify(await p.console.log(owner, { action: 'connector.test' }))).not.toContain('live-key');
    // Changing the draft clears the test.
    await p.consoleConnectors.saveDraft(reviewer, SMS('1.0.0', { summary: 'Text messages to phones in Kenya' }), 'Better summary');
    expect((await p.consoleConnectors.connector(reviewer, 'local-sms')).versions[0]?.test?.current).toBe(false);
    expect(await code(p.consoleConnectors.publish(reviewer, 'local-sms', '1.0.0', 'Ready for clients'))).toMatch(/see it pass/);
    await p.consoleConnectors.test(
      reviewer,
      'local-sms',
      '1.0.0',
      { fields: { server: base }, secrets: { apiKey: 'live-key' } },
      { kind: 'test' },
    );
    await p.consoleConnectors.publish(reviewer, 'local-sms', '1.0.0', 'Ready for clients');
    expect((await p.consoleConnectors.connector(reviewer, 'local-sms')).listing.published).toBe('1.0.0');
  });

  it('offers published connectors to workspaces, which stay on their version until they upgrade', async () => {
    expect(await run('connectors.catalog', { brief: true })).toEqual([
      { source: 'platform', key: 'local-sms', name: 'Local SMS', summary: 'Text messages to phones in Kenya', category: 'messaging' },
    ]);
    const [full] = await run<{ label: string; publisher: string }[]>('connectors.catalog');
    expect(full).toMatchObject({ label: 'official', publisher: 'EpochWeave' });
    await run('connections.define', {
      connection: {
        key: 'sms',
        kind: 'connector',
        name: 'Shop SMS',
        config: { connector: 'local-sms', source: 'platform', fields: { server: base } },
        secrets: { apiKey: 'live-key' },
      },
    });
    expect(await run('connections.act', { connection: 'sms', action: 'send', input: { to: '+2547', text: 'Hi' } })).toMatchObject({
      ok: true,
    });

    // A workflow step made now records 1.0.0 (ADR 0040).
    expect(await run('connections.pin', { key: 'sms' })).toEqual({ connector: 'local-sms', version: '1.0.0' });
    await run('workflows.save', {
      key: 'textOld',
      workflow: {
        name: 'Text with the first version',
        trigger: { type: 'manual' },
        steps: [{ id: 'send', type: 'connectorAction', connection: 'sms', action: 'send', input: { to: '+2547', text: 'Old' } }],
      },
    });

    // 1.1.0 sends to a new address. The saved step keeps 1.0.0; new steps and direct use get 1.1.0.
    const v2 = SMS('1.1.0', { summary: 'Texts, now with ids' });
    const send = v2.actions?.[0];
    if (!send) throw new Error('no action');
    v2.actions = [{ ...send, request: { ...send.request, path: '/sms/v2' } }];
    await p.consoleConnectors.saveDraft(reviewer, v2, 'New version');
    await p.consoleConnectors.test(
      reviewer,
      'local-sms',
      '1.1.0',
      { fields: { server: base }, secrets: { apiKey: 'live-key' } },
      { kind: 'test' },
    );
    await p.consoleConnectors.publish(reviewer, 'local-sms', '1.1.0', 'Ship the new version');
    const [latest] = await run<{ definition: { version: string } }[]>('connectors.catalog');
    expect(latest?.definition.version).toBe('1.1.0');
    expect(await run('connections.pin', { key: 'sms' })).toEqual({ connector: 'local-sms', version: '1.1.0' });
    expect(
      await run<{ definition: { version: string; actions: { request: { path: string } }[] } }>('connectors.get', {
        source: 'platform',
        key: 'local-sms',
        version: '1.0.0',
      }),
    ).toMatchObject({ definition: { version: '1.0.0', actions: [{ request: { path: '/sms' } }] } });
    await run('workflows.save', {
      key: 'textNew',
      workflow: {
        name: 'Text with the newest version',
        trigger: { type: 'manual' },
        steps: [{ id: 'send', type: 'connectorAction', connection: 'sms', action: 'send', input: { to: '+2547', text: 'New' } }],
      },
    });
    const ranAt = async (workflow: string): Promise<string | undefined> => {
      const before = sent.length;
      await run('workflows.start', { workflow });
      await p.workflows.tick();
      return sent.slice(before).at(-1)?.path;
    };
    expect(await ranAt('workflow:custom.textOld')).toBe('/sms');
    expect(await ranAt('workflow:custom.textNew')).toBe('/sms/v2');
    await run('connections.act', { connection: 'sms', action: 'send', input: { to: '+2547', text: 'Direct' } });
    expect(sent.at(-1)?.path).toBe('/sms/v2');

    // A pulled version is offered to nobody new but keeps working for connections on it.
    expect(await code(p.consoleConnectors.pull(reviewer, 'local-sms', '1.1.0', 'Found a problem', '000000'))).toMatch(
      /^UNAUTHENTICATED|FORBIDDEN|VALIDATION/,
    );
    await p.consoleConnectors.pull(reviewer, 'local-sms', '1.1.0', 'Found a problem in 1.1.0', staff.code(reviewer));
    const [after] = await run<{ definition: { version: string } }[]>('connectors.catalog');
    expect(after?.definition.version).toBe('1.0.0');
    expect(await run('connections.act', { connection: 'sms', action: 'send', input: { to: '+2547', text: 'Still works' } })).toMatchObject({
      ok: true,
    });
    // The step saved on 1.1.0 keeps running it after it is pulled.
    expect(await ranAt('workflow:custom.textNew')).toBe('/sms/v2');
    expect(await ranAt('workflow:custom.textOld')).toBe('/sms');
  });

  it('keeps OAuth app secrets sealed, set and replaced only by staff', async () => {
    expect(await code(p.consoleConnectors.setOauthApp(support, 'local-sms', 'id-1', 'secret-1', 'Our app'))).toMatch(/^FORBIDDEN/);
    expect(await code(p.consoleConnectors.setOauthApp(reviewer, 'local-sms', 'id-1', undefined, 'Our app at the service'))).toMatch(
      /Give the client secret/,
    );
    await p.consoleConnectors.setOauthApp(reviewer, 'local-sms', 'id-1', 'secret-1', 'Our app at the service');
    await p.consoleConnectors.setOauthApp(reviewer, 'local-sms', 'id-2', undefined, 'New client id, same secret');
    expect(await p.connectorRegistry.oauthApp('local-sms')).toEqual({ clientId: 'id-2', clientSecret: 'secret-1' });
    const listed = (await p.consoleConnectors.list(reviewer)).find((c) => c.key === 'local-sms');
    expect(listed?.oauthApp).toMatchObject({ clientId: 'id-2' });
    expect(JSON.stringify(listed)).not.toContain('secret-1');
    const row = await p.db.ownerDb.selectFrom('ew.connector_oauth_apps').select('client_secret').executeTakeFirstOrThrow();
    expect(row.client_secret).not.toContain('secret-1');
    await p.consoleConnectors.removeOauthApp(reviewer, 'local-sms', 'We no longer use it');
    expect(await p.connectorRegistry.oauthApp('local-sms')).toBeUndefined();
  });
});

describe('developers publish connectors for review', () => {
  it('waits for review, cannot be approved untested, and reaches workspaces once approved', async () => {
    const pub = await p.console.invitePublisher(reviewer, { name: 'Acme Tools', ownerEmail: 'dev@acme.test', reason: 'Asked to publish' });
    await p.marketplace.addKey(dev, pub.id, devKey.publicKey);
    devToken = (await p.marketplace.createToken(dev, pub.id, 'Laptop')).token;
    const pkg = (v: string, extra: Partial<ConnectorDefinitionInput> = {}) =>
      JSON.stringify(signPackage(packConnector(SMS(v, { key: 'acme-sms', name: 'Acme SMS', ...extra })), 'publisher', devKey.privateKey));
    expect(await code(p.connectorRegistry.publish('ewp_wrong', pkg('1.0.0')))).toMatch(/^UNAUTHENTICATED/);
    expect(await code(p.connectorRegistry.publish(devToken, JSON.stringify(packConnector(SMS('1.0.0', { key: 'acme-sms' })))))).toMatch(
      /did not pass the checks/,
    );
    expect(await code(p.connectorRegistry.publish(devToken, pkg('1.0.0', { key: 'local-sms' })))).toMatch(/did not pass the checks/);
    expect(await p.connectorRegistry.publish(devToken, pkg('1.0.0'))).toEqual({ key: 'acme-sms', version: '1.0.0', status: 'waiting' });
    expect(await code(p.connectorRegistry.publish(devToken, pkg('1.0.0')))).toMatch(/did not pass the checks/);
    expect((await p.consoleConnectors.queue(reviewer, 'waiting')).map((v) => [v.key, v.publisher])).toEqual([['acme-sms', 'Acme Tools']]);
    expect(await code(p.consoleConnectors.approve(reviewer, 'acme-sms', '1.0.0', 'Looks good'))).toMatch(/see it pass/);
    await p.consoleConnectors.test(
      reviewer,
      'acme-sms',
      '1.0.0',
      { fields: { server: base }, secrets: { apiKey: 'live-key' } },
      { kind: 'test' },
    );
    await p.consoleConnectors.approve(reviewer, 'acme-sms', '1.0.0', 'Tested against the sandbox');
    const listed = (await run<{ definition: { key: string }; label: string; publisher: string }[]>('connectors.catalog')).find(
      (c) => c.definition.key === 'acme-sms',
    );
    expect(listed).toMatchObject({ label: 'community', publisher: 'Acme Tools' });
    expect(await p.connectorRegistry.publish(devToken, pkg('1.1.0'))).toMatchObject({ status: 'waiting' });
    await p.consoleConnectors.reject(reviewer, 'acme-sms', '1.1.0', 'The test request needs a real path');
    expect((await p.consoleConnectors.connector(reviewer, 'acme-sms')).versions.map((v) => [v.version, v.status, v.reason])).toEqual([
      ['1.1.0', 'rejected', 'The test request needs a real path'],
      ['1.0.0', 'approved', null],
    ]);
  });

  it('refuses staff drafts on a publisher’s key', async () => {
    expect(await code(p.consoleConnectors.saveDraft(reviewer, SMS('2.0.0', { key: 'acme-sms' }), 'Taking it over'))).toMatch(
      /belongs to a marketplace publisher/,
    );
  });
});

describe('workspace connectors', () => {
  it('are refused unless staff turn the switch on for the platform or the workspace', async () => {
    const own = { ...SMS('1.0.0'), key: 'shop-own' };
    expect(await run('connectors.custom')).toEqual({ allowed: false });
    expect(await code(run('connectors.save', { definition: own }))).toMatch(/^FEATURE_OFF/);
    await p.operations.setWorkspaceSwitch(owner, shop.tenant, 'workspaceConnectors', true, 'They build their own integrations');
    // Switches are read again after a short while; wait it out.
    await new Promise((r) => setTimeout(r, 10_100));
    expect(await run('connectors.custom')).toEqual({ allowed: true });
    expect(await run('connectors.save', { definition: own })).toMatchObject({ source: 'workspace', version: 1 });
    expect(await code(run('connectors.save', { definition: SMS('1.0.0') }))).toMatch(/is a published connector/);
    const sw = (await p.operations.switches(owner)).find((s) => s.key === 'workspaceConnectors');
    expect(sw).toMatchObject({ enabled: false, onIn: [{ tenantId: shop.tenant, name: 'Shop' }] });

    // The connector belongs to Shop alone: not another workspace, not the console or marketplace.
    const devRun = <T = unknown>(command: string, input: unknown = {}): Promise<T> =>
      p.bus.execute(ctx(devTenant, dev), command, input) as Promise<T>;
    expect(await devRun('connectors.custom')).toEqual({ allowed: false });
    expect(await code(devRun('connectors.save', { definition: { ...own, key: 'acme-own' } }))).toMatch(/^FEATURE_OFF/);
    expect(await code(devRun('connectors.get', { source: 'workspace', key: 'shop-own' }))).toMatch(/^NOT_FOUND/);
    expect((await devRun<{ key: string }[]>('connectors.catalog', { brief: true })).map((c) => c.key)).not.toContain('shop-own');
    expect((await p.consoleConnectors.list(reviewer)).map((c) => c.key)).not.toContain('shop-own');

    // On for everyone, then off again: Shop, turned on by itself, keeps it; the others lose it.
    await p.operations.setSwitch(owner, 'workspaceConnectors', true, 'Everyone may write connectors');
    await new Promise((r) => setTimeout(r, 10_100));
    expect(await devRun('connectors.custom')).toEqual({ allowed: true });
    await p.operations.setSwitch(owner, 'workspaceConnectors', false, 'Back to chosen workspaces', staff.code(owner));
    await new Promise((r) => setTimeout(r, 10_100));
    expect(await devRun('connectors.custom')).toEqual({ allowed: false });
    expect(await run('connectors.custom')).toEqual({ allowed: true });
    // Turned off for one workspace, it stays off there even when on for everyone.
    await p.operations.setWorkspaceSwitch(owner, shop.tenant, 'workspaceConnectors', false, 'Paused for this client');
    await p.operations.setSwitch(owner, 'workspaceConnectors', true, 'Everyone may write connectors');
    await new Promise((r) => setTimeout(r, 10_100));
    expect(await run('connectors.custom')).toEqual({ allowed: false });
    expect(await devRun('connectors.custom')).toEqual({ allowed: true });
  }, 60_000);
});
