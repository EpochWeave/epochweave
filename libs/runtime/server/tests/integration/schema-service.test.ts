/** The platform as it runs in production: its logins cannot read records past their workspace or change a table (ADR 0052). */
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { createTestDatabase, tenantSchema, type TestDatabase } from '@ew/platform/tenancy';
import { createPlatform, ownSchemaWork, remoteSchemaWork, schemaService, type Platform, type SchemaWork } from '../../src';

const TOKEN = 'the shared token of these tests';
const PASS = 'a long and memorable passphrase';
let t: TestDatabase;
let work: SchemaWork;
let server: Server;
let url: string;
let p: Platform;
let ws: string;
let owner: string;

const connect = (systemUrl: string): Promise<Platform> =>
  createPlatform({
    schema: { url, token: TOKEN },
    systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-schema-test-${randomBytes(6).toString('hex')}`,
    },
  });
const run = <T>(name: string, input: unknown = {}): Promise<T> => {
  const actor = { type: 'user' as const, id: owner };
  return p.bus.execute({ tenantId: ws, actor, access: p.access.for(ws, actor) }, name, input) as Promise<T>;
};
const apply = async (approveDestructive: boolean, ...ops: unknown[]): Promise<void> => {
  const { version } = await run<{ version: number }>('metadata.resolved');
  await run('metadata.apply', { expectedVersion: version, changeSet: { title: 'Change', source: 'user', approveDestructive, ops } });
};
const define = (id: string, type: string, props: Record<string, unknown>) => ({
  op: 'upsertEntry',
  entry: { op: 'define', id, type, props },
});
const refusal = async (systemUrl: string, sql: string): Promise<string> => {
  const c = new Client({ connectionString: systemUrl });
  await c.connect();
  try {
    await c.query(sql);
    return 'allowed';
  } catch (e) {
    return e instanceof Error ? e.message : '';
  } finally {
    await c.end();
  }
};
const post = async (path: string, body: unknown, token = TOKEN): Promise<number> =>
  (await fetch(new URL(path, url), { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).status;

beforeAll(async () => {
  t = await createTestDatabase({ ordinaryOwner: { bypassRls: true } });
  work = ownSchemaWork(t.urls.ownerUrl);
  let ready = false;
  server = schemaService({ work, token: TOKEN, ready: () => ready, log: () => undefined }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  // The platform starts first and waits for the tables.
  const starting = connect(t.urls.systemUrl);
  await work.ready();
  ready = true;
  p = await starting;
  const s = await p.identity.signUp({ email: 'owner@schema.test', password: PASS, displayName: 'Owner', workspaceName: 'Narrow' });
  ws = s.tenantId;
  owner = s.session.user.id;
  await p.access.settle();
  await apply(
    false,
    define('object:custom.job', 'object', { key: 'custom.job', labelSingular: 'Job', labelPlural: 'Jobs', titleField: 'title' }),
    define('field:custom.job.title', 'field', { object: 'custom.job', key: 'title', type: 'text', label: 'Title' }),
  );
  await run('records.create', { object: 'custom.job', values: { title: 'Private' } });
}, 120_000);
afterAll(async () => {
  await p.close();
  server.close();
  await work.close();
  await t.drop();
});

describe('a platform that does not own its tables', () => {
  it('makes a workspace, changes its tables and keeps records in them', async () => {
    const { records } = await run<{ records: RecordJson[] }>('records.list', { object: 'custom.job' });
    expect(records.map((r) => r.values['title'])).toEqual(['Private']);
  });

  it('hears why a change is refused, as before', async () => {
    await expect(remoteSchemaWork({ url, token: TOKEN }).sync(ws, [], { approveDestructive: false })).rejects.toMatchObject({
      code: 'DESTRUCTIVE_CHANGE_NEEDS_APPROVAL',
    });
  });

  it.each(['systemUrl', 'consoleUrl'] as const)('has a %s login that reaches no record and changes no table', async (login) => {
    const records = `"${tenantSchema(ws)}"."custom__job"`;
    expect(await refusal(t.urls[login], `SELECT * FROM ${records}`)).toContain('permission denied for schema');
    expect(await refusal(t.urls[login], 'ALTER TABLE ew.tenants ADD COLUMN x text')).toContain('must be owner');
    expect(await refusal(t.urls[login], 'CREATE TABLE ew.mine (id text)')).toContain('permission denied for schema ew');
    expect(await refusal(t.urls[login], `DROP SCHEMA "${tenantSchema(ws)}" CASCADE`)).toContain('must be owner');
    expect(await refusal(t.urls[login], 'SET ROLE ew_owner')).toContain('permission denied');
  });

  it('keeps staff out of reach of the API and the worker', async () => {
    expect(await refusal(t.urls.systemUrl, 'SELECT * FROM ew.staff')).toContain('permission denied for table staff');
    expect(await refusal(t.urls.systemUrl, 'SELECT * FROM ew.staff_log')).toContain('permission denied for table staff_log');
  });

  it('does not start with the owner’s login', async () => {
    await expect(connect(t.urls.ownerUrl)).rejects.toThrow(/may change tables/);
  });
});

describe('the schema service', () => {
  it('answers only who has its token', async () => {
    expect(await post('/v1/provision', { tenantId: ws, name: 'x' }, 'something else that is long enough')).toBe(401);
  });

  it('takes no names or types that metadata could not lead to', async () => {
    const column = { field: 'a', column: 'a', sqlType: 'text', unique: false };
    const ask = (c: Record<string, unknown>, table = 'custom__job'): Promise<number> =>
      post('/v1/sync', {
        tenantId: ws,
        desired: [{ object: 'custom.job', table, columns: [{ ...column, ...c }] }],
        approveDestructive: true,
      });
    expect(await ask({ sqlType: 'text; DROP SCHEMA ew CASCADE' })).toBe(422);
    expect(await ask({ column: 'a" text; --' })).toBe(422);
    expect(await ask({ column: 'tenant_id' })).toBe(422);
    expect(await ask({}, 'x"."y')).toBe(422);
    expect(await post('/v1/sync', { tenantId: 'ew', desired: [], approveDestructive: true })).toBe(422);
    expect(await post('/v1/query', { sql: 'SELECT 1' })).toBe(404);
  });

  it('does not remove a workspace that is in use', async () => {
    await expect(remoteSchemaWork({ url, token: TOKEN }).drop(ws)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await run<{ records: unknown[] }>('records.list', { object: 'custom.job' })).records).toHaveLength(1);
  });
});
