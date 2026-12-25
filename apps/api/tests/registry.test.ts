/**
 * The registry over HTTP (ADR 0030): a reviewer invites a publisher, its member registers a key and
 * a token, `ew-module publish` uploads a signed package, the reviewer approves it, and the
 * workspace catalog lists it.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { generateSigningKey, packModule, signPackage, type ModulePackage } from '@ew/runtime/module-host';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, type Platform } from '@ew/runtime/server';
import { createApp } from '../src/http/create-app';

const PASS = 'a long and memorable passphrase';
let t: TestDatabase;
let platform: Platform;
let app: NestFastifyApplication;
const registryKey = generateSigningKey();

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
async function publish(file: string, token: string) {
  const res = await app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: 'POST',
      url: '/v1/registry/packages',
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
    const reviewer = await signUp('reviewer@ew.test');
    const dev = await signUp('dev@acme.test');
    await t.db.owner.query(
      "INSERT INTO ew.platform_roles (user_id, role) SELECT id, 'reviewer' FROM ew.users WHERE email = 'reviewer@ew.test'",
    );
    expect((await call('GET', '/v1/registry/key')).json['publicKey']).toBe(registryKey.publicKey);
    expect((await call('GET', '/v1/registry/me', undefined, reviewer.token)).json).toMatchObject({ reviewer: true, publishers: [] });

    expect((await call('POST', '/v1/registry/publishers', { name: 'Acme', ownerEmail: 'dev@acme.test' }, dev.token)).status).toBe(403);
    const pub = await call('POST', '/v1/registry/publishers', { name: 'Acme', ownerEmail: 'dev@acme.test' }, reviewer.token);
    expect(pub.status).toBe(201);
    const id = String(pub.json['id']);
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

    const queue = await call('GET', '/v1/registry/review', undefined, reviewer.token);
    expect((queue.json['versions'] as { key: string }[]).map((v) => v.key)).toEqual(['acme-visits']);
    expect((await call('GET', '/v1/registry/review', undefined, dev.token)).status).toBe(403);
    expect((await call('POST', '/v1/registry/review/acme-visits/1.0.0/approve', {}, reviewer.token)).status).toBe(204);
    const mine = await call('GET', '/v1/registry/versions/mine', undefined, dev.token);
    expect((mine.json['versions'] as { status: string }[])[0]?.status).toBe('approved');

    const offer = await call('POST', `/v1/workspaces/${dev.ws}/commands/modules.available`, {}, dev.token);
    const listed = ((offer.json['result'] as { modules: { key: string; label: string; categories?: string[] }[] }).modules ?? []).find(
      (m) => m.key === 'acme-visits',
    );
    expect(listed).toMatchObject({ label: 'community', categories: ['operations'] });
  });
});
