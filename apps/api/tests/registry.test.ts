/**
 * The registry over HTTP (ADR 0030): staff invite a publisher in the operator console (ADR 0031),
 * its member registers a key and a token, `ew-module publish` uploads a signed package, staff
 * approve it, and the workspace catalog lists it. The customer API has no review routes, and a
 * suspended workspace answers nothing.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { base32Decode, hotp, totpStep } from '@ew/platform/identity';
import { SecretBox } from '@ew/platform/secrets';
import type { StaffActor } from '@ew/platform/staff';
import { FixedClock } from '@ew/shared/utils';
import { generateSigningKey, packConnector, packModule, signPackage, type ModulePackage } from '@ew/runtime/module-host';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { createApp } from '../src/http/create-app';

const PASS = 'a long and memorable passphrase';
let t: TestDatabase;
let platform: Platform;
let app: NestFastifyApplication;
const registryKey = generateSigningKey();
const clock = new FixedClock(new Date('2026-12-25T08:00:00Z'));
let secret = '';
const totp = (): string => {
  clock.advance(30_000);
  return hotp(base32Decode(secret), totpStep(clock.now()));
};
/** The first owner of the console, enrolled with an authenticator. */
async function staffOwner(): Promise<StaffActor> {
  const first = await platform.staff.createFirstOwner({ email: 'owner@epochweave.test', name: 'Owner' });
  secret = (await platform.staff.inviteDetails(first.inviteToken)).secret;
  const r = await platform.staff.acceptInvite(first.inviteToken, { password: 'a long staff passphrase', code: totp() });
  return { staff: r.session.staff };
}

async function call(method: 'GET' | 'POST', url: string, body?: unknown, token?: string) {
  const res = await app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  return { status: res.statusCode, json: res.body === '' ? {} : (JSON.parse(res.body) as Record<string, unknown>) };
}
/** What `ew-module publish` sends: the package file's text, with a publishing token. */
async function publish(file: string, token: string, url = '/v1/registry/packages') {
  const res = await app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: 'POST',
      url,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: readFileSync(file, 'utf8'),
    });
  return { status: res.statusCode, json: JSON.parse(res.body) as { status?: string; message?: string; details?: { problems?: string[] } } };
}

const mod: ModulePackage = {
  manifest: {
    key: 'acme-visits',
    name: 'Acme Visits',
    version: '1.0.0',
    tier: 'partner',
    description: 'Site visits',
    publisher: 'Acme',
    categories: ['operations'],
  },
  layer: [
    {
      op: 'define',
      id: 'object:acmevisits.visit',
      type: 'object',
      props: { key: 'acmevisits.visit', labelSingular: 'Visit', labelPlural: 'Visits' },
    },
    {
      op: 'define',
      id: 'field:acmevisits.visit.place',
      type: 'field',
      props: { object: 'acmevisits.visit', key: 'place', type: 'text', label: 'Place' },
    },
  ],
};

beforeAll(async () => {
  t = await createTestDatabase();
  const owner = t.db.owner.options as { connectionString: string };
  const appDb = t.db.app.options as { connectionString: string };
  platform = await createPlatform({
    ownerUrl: owner.connectionString,
    appUrl: appDb.connectionString,
    registryDir: fileURLToPath(new URL('../../../modules/', import.meta.url)),
    registrySigningKey: registryKey.privateKey,
    clock,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-registry-api-${randomBytes(6).toString('hex')}`,
    },
  });
  app = await createApp(platform, { AUTH_RATE_LIMIT: 100, WEB_URL: 'http://web.test' }, () => undefined);
});
afterAll(async () => {
  await app.close();
  await platform.close();
  await t.drop();
});

async function signUp(email: string): Promise<{ token: string; ws: string }> {
  const r = await call('POST', '/v1/auth/sign-up', { email, password: PASS, displayName: email.split('@')[0], workspaceName: email });
  const me = await call('GET', '/v1/auth/me', undefined, String(r.json['token']));
  return { token: String(r.json['token']), ws: String((me.json['workspaces'] as { tenantId: string }[])[0]?.tenantId) };
}

describe('the registry over HTTP', () => {
  it('from invitation to a listed module', async () => {
    const staff = await staffOwner();
    const dev = await signUp('dev@acme.test');
    expect((await call('GET', '/v1/registry/key')).json['publicKey']).toBe(registryKey.publicKey);
    expect((await call('GET', '/v1/registry/me', undefined, dev.token)).json).toEqual({ publishers: [] });

    // Inviting publishers and review are not on the customer API.
    expect((await call('POST', '/v1/registry/publishers', { name: 'Acme', ownerEmail: 'dev@acme.test' }, dev.token)).status).toBe(404);
    const id = (await platform.console.invitePublisher(staff, { name: 'Acme', ownerEmail: 'dev@acme.test', reason: 'Asked to publish' }))
      .id;
    const key = generateSigningKey();
    expect((await call('POST', `/v1/registry/publishers/${id}/keys`, { publicKey: key.publicKey }, dev.token)).json).toEqual({
      keyId: key.keyId,
    });
    const publishing = String((await call('POST', `/v1/registry/publishers/${id}/tokens`, { name: 'CI' }, dev.token)).json['token']);

    // What the developer runs: pack, sign, publish.
    const dir = mkdtempSync(join(tmpdir(), 'ew-reg-'));
    const file = join(dir, 'acme-visits-1.0.0.ewpkg');
    writeFileSync(
      file,
      JSON.stringify(
        signPackage(
          packModule(mod, () => new Uint8Array()),
          'publisher',
          key.privateKey,
        ),
      ),
    );
    expect(await publish(file, `ewp_${'x'.repeat(43)}`)).toMatchObject({
      status: 401,
      json: { message: 'That publishing token is not valid' },
    });
    expect(await publish(file, publishing)).toEqual({ status: 201, json: { key: 'acme-visits', version: '1.0.0', status: 'waiting' } });
    const again = await publish(file, publishing);
    expect(again.status).toBe(422);
    expect(again.json.details?.problems?.join()).toMatch(/exists already/);

    expect((await call('GET', '/v1/registry/review', undefined, dev.token)).status).toBe(404);
    expect((await call('POST', '/v1/registry/review/acme-visits/1.0.0/approve', {}, dev.token)).status).toBe(404);
    expect((await platform.console.queue(staff)).map((v) => v.key)).toEqual(['acme-visits']);
    await platform.console.approve(staff, 'acme-visits', '1.0.0', 'Two plain fields, fine');
    const mine = await call('GET', '/v1/registry/versions/mine', undefined, dev.token);
    expect((mine.json['versions'] as { status: string }[])[0]?.status).toBe('approved');

    const offer = await call('POST', `/v1/workspaces/${dev.ws}/commands/modules.available`, {}, dev.token);
    const listed = ((offer.json['result'] as { modules: { key: string; label: string; categories?: string[] }[] }).modules ?? []).find(
      (m) => m.key === 'acme-visits',
    );
    expect(listed).toMatchObject({ label: 'community', categories: ['operations'] });

    // A suspended workspace refuses every command, with a code the web app shows.
    await platform.console.suspend(staff, dev.ws, 'Testing suspension', totp());
    const refused = await call('POST', `/v1/workspaces/${dev.ws}/commands/modules.available`, {}, dev.token);
    expect(refused).toMatchObject({ status: 423, json: { code: 'WORKSPACE_SUSPENDED' } });
    await platform.console.restore(staff, dev.ws, 'Done testing');
    expect((await call('POST', `/v1/workspaces/${dev.ws}/commands/modules.available`, {}, dev.token)).status).toBe(200);

    // The same publisher uploads a connector (`ew connector publish`); it waits for review (ADR 0039).
    const conn = join(dir, 'acme-sms-1.0.0.ewconn');
    const definition = {
      schema: 1,
      key: 'acme-sms',
      version: '1.0.0',
      name: 'Acme SMS',
      summary: 'Texts',
      category: 'messaging',
      baseUrl: 'https://sms.acme.test',
      auth: { type: 'none' },
      actions: [{ key: 'send', name: 'Send', kind: 'write', request: { method: 'POST', path: '/send' } }],
    };
    writeFileSync(conn, JSON.stringify(signPackage(packConnector(definition), 'publisher', key.privateKey)));
    expect(await publish(conn, publishing, '/v1/registry/connectors')).toEqual({
      status: 201,
      json: { key: 'acme-sms', version: '1.0.0', status: 'waiting' },
    });
    expect((await platform.consoleConnectors.queue(staff, 'waiting')).map((v) => v.key)).toEqual(['acme-sms']);
  });
});
