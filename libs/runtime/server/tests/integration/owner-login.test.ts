/**
 * The work that spans workspaces, on a database owned as in production: by an ordinary login, not a
 * superuser. Workspace tables force row-level security on their owner too, so without BYPASSRLS each
 * of these finds no rows and raises no error.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import type { FileLinks } from '@ew/platform/files';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';
import { s3 } from './storage';

const PASS = 'a long and memorable passphrase';
const JOB = 'custom.job';
const MINUTE = 60_000;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
// Links to storage are signed with the real time, so the test clock starts there.
const clock = new FixedClock(new Date());
let t: TestDatabase;
let p: Platform;
let ws: string;
let owner: string;

const run = <T>(name: string, input: unknown = {}, id = owner): Promise<T> => {
  const actor = { type: 'user' as const, id };
  return p.bus.execute({ tenantId: ws, actor, access: p.access.for(ws, actor) }, name, input) as Promise<T>;
};
const TASK = 'custom.task';
const define = (id: string, type: string, props: Record<string, unknown>) => ({
  op: 'upsertEntry',
  entry: { op: 'define', id, type, props },
});
const object = (key: string, one: string, many: string) =>
  define(`object:${key}`, 'object', { key, labelSingular: one, labelPlural: many, titleField: 'title' });
const field = (of: string, key: string, type: string, label: string) =>
  define(`field:${of}.${key}`, 'field', { object: of, key, type, label });
const apply = async (...ops: unknown[]): Promise<void> => {
  const { version } = await run<{ version: number }>('metadata.resolved');
  await run('metadata.apply', { expectedVersion: version, changeSet: { title: 'Change', source: 'user', ops } });
};
const create = (title: string, values: Record<string, unknown> = {}): Promise<RecordJson> =>
  run('records.create', { object: JOB, values: { title, ...values } });
const tasks = async (): Promise<unknown[]> =>
  (await run<{ records: RecordJson[] }>('records.list', { object: TASK })).records.map((r) => r.values['title']);

const connect = (db: TestDatabase): Promise<Platform> =>
  createPlatform({
    schema: { ownerUrl: db.urls.ownerUrl },
    systemUrl: db.urls.systemUrl,
    appUrl: db.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-owner-test-${randomBytes(6).toString('hex')}`,
    },
    files: { store: s3 },
    clock,
  });

beforeAll(async () => {
  t = await createTestDatabase({ ordinaryOwner: { bypassRls: true } });
  p = await connect(t);
  const s = await p.identity.signUp({ email: 'owner@login.test', password: PASS, displayName: 'Owner', workspaceName: 'Login' });
  ws = s.tenantId;
  owner = s.session.user.id;
  await p.access.settle();
  await apply(
    object(JOB, 'Job', 'Jobs'),
    field(JOB, 'title', 'text', 'Title'),
    field(JOB, 'hours', 'integer', 'Hours'),
    field(JOB, 'photos', 'image', 'Photos'),
    object(TASK, 'Task', 'Tasks'),
    field(TASK, 'title', 'text', 'Title'),
  );
}, 120_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('with an owner login that is not a superuser', () => {
  it('a person joins by invitation', async () => {
    const { token } = await run<{ token: string }>('members.invite', { email: 'client@login.test', role: 'viewer' });
    const joined = await p.identity.joinByInvitation({ token, displayName: 'Client', password: PASS });
    expect(joined.tenantId).toBe(ws);
    await p.access.settle();
    await expect(run('records.list', { object: JOB }, joined.session.user.id)).resolves.toMatchObject({ records: [] });
  });

  it('an event reaches a workflow', async () => {
    await apply(
      define('workflow:custom.follow', 'workflow', {
        name: 'Follow up',
        trigger: { type: 'recordEvent', object: JOB, event: 'created' },
        steps: [{ id: 'next', type: 'recordCreate', object: TASK, values: { title: 'Call the client' } }],
      }),
    );
    await create('Repair');
    expect((await p.events.relay()).published).toBeGreaterThan(0);
    await p.workflows.tick();
    expect(await tasks()).toContain('Call the client');
  });

  it('a file is processed', async () => {
    const target = { object: JOB, field: 'photos' };
    const { id, upload } = await run<{ id: string; upload: string }>('files.start', { ...target, name: 'a.png', size: PIXEL.length });
    expect((await fetch(upload, { method: 'PUT', body: PIXEL })).status).toBe(200);
    await run('files.finish', { ...target, id });
    const job = await create('With a photo', { photos: [{ id }] });
    while ((await p.files.tick()).handled > 0);
    const { files } = await run<{ files: Record<string, FileLinks> }>('files.links', { object: JOB, records: [job.id] });
    expect(files[id]?.state).toBe('ready');
  });

  it('existing records are worked out again when a calculation is added', async () => {
    const job = await create('Paint', { hours: 3 });
    const made = await run<{ field: Record<string, unknown>; model: { id: string; props: Record<string, unknown> } }>('calculations.try', {
      object: JOB,
      label: 'Double',
      calculation: { field: 'double', formula: 'hours * 2', sums: {}, empty: 'blank', round: true },
    });
    await apply(define(`field:${JOB}.double`, 'field', made.field), define(made.model.id, 'model', made.model.props));
    while (await p.recalculations.runNext());
    expect((await run<RecordJson>('records.get', { object: JOB, id: job.id })).values['double']).toBe('6');
  });

  it('a schedule fires', async () => {
    await apply(
      define('workflow:custom.daily', 'workflow', {
        name: 'Daily',
        trigger: { type: 'schedule', cron: '* * * * *' },
        steps: [{ id: 'note', type: 'recordCreate', object: TASK, values: { title: 'Daily check' } }],
      }),
    );
    clock.advance(2 * MINUTE);
    expect(await p.triggers.fire()).toBe(1);
    await p.workflows.tick();
    expect(await tasks()).toContain('Daily check');
  });
});

async function asSuperuser(statement: string): Promise<void> {
  const admin = new Client({
    connectionString: process.env['EW_TEST_ADMIN_URL'] ?? 'postgres://ew_owner:ew_owner_dev@localhost:55432/postgres',
  });
  await admin.connect();
  await admin.query(statement).finally(() => admin.end());
}

describe('with an owner login that row-level security applies to', () => {
  it('the platform refuses to start, says what to run, and starts once that was run', async () => {
    const blind = await createTestDatabase({ ordinaryOwner: { bypassRls: true } });
    await asSuperuser(`ALTER ROLE ${blind.name} NOBYPASSRLS`);
    try {
      const refusal = await connect(blind).then(
        () => '',
        (e: unknown) => (e instanceof Error ? e.message : ''),
      );
      const [fix] = /ALTER ROLE \S+ BYPASSRLS$/.exec(refusal) ?? [];
      expect(refusal).toContain('row-level security');
      expect(fix).toBe(`ALTER ROLE ${blind.name} BYPASSRLS`);
      await asSuperuser(fix ?? '');
      await (await connect(blind)).close();
    } finally {
      await blind.drop();
    }
  });
});
