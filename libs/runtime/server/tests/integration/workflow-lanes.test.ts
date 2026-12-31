/** Workflow runs of different workspaces go side by side, those of one workspace in turn, and none is done twice. */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import type { RecordJson } from '@ew/platform/data';
import { createPlatform, type Platform } from '../../src';
import { define, field, object, openLodge, type Lodge } from './lodge';

const NOTE = 'custom.note';
const FLOW = 'workflow:custom.w';
let lodge: Lodge;
let second: Platform;
let cafe: { ws: string; owner: string };
const setup = [
  object(NOTE, 'Note', 'Notes', 'title'),
  field(NOTE, 'title', 'text', 'Title'),
  field(NOTE, 'done', 'text', 'Done'),
  define(FLOW, 'workflow', {
    name: 'W',
    enabled: true,
    trigger: { type: 'manual', object: NOTE },
    steps: [
      { id: 'mark', type: 'recordUpdate', object: NOTE, record: { $formula: 'record.id' }, values: { done: 'yes' } },
      { id: 'log', type: 'recordCreate', object: NOTE, values: { title: { $formula: '"after " & record.title' } } },
    ],
  }),
];

const inCafe = <T>(name: string, input: unknown): Promise<T> => {
  const actor = { type: 'user' as const, id: cafe.owner };
  const ctx: CommandContext = { tenantId: cafe.ws, actor, access: lodge.p.access.for(cafe.ws, actor) };
  return lodge.p.bus.execute(ctx, name, input) as Promise<T>;
};
const start = async (record: RecordJson): Promise<string> =>
  (await lodge.run<{ runId: string }>('workflows.start', { workflow: FLOW, recordId: record.id })).runId;
const status = async (runId: string): Promise<string> => (await lodge.run<{ status: string }>('workflows.run', { runId })).status;
const titles = async (): Promise<unknown[]> =>
  (await lodge.run<{ records: RecordJson[] }>('records.list', { object: NOTE })).records.map((r) => r.values['title']);

/** Someone else is changing a record, so a step that changes it waits until `release`. */
async function hold(record: RecordJson): Promise<{ release: () => Promise<void> }> {
  const c = await lodge.t.db.app.connect();
  await c.query('BEGIN');
  await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [lodge.ws]);
  const { rows } = await c.query<{ nspname: string; relname: string }>(
    `SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r' AND n.nspname LIKE '%' || replace($1, '-', '') || '%' AND c.relname LIKE '%note'`,
    [lodge.ws],
  );
  const table = rows[0];
  if (!table) throw new Error('No table for notes');
  await c.query(`SELECT 1 FROM "${table.nspname}"."${table.relname}" WHERE id = $1 FOR UPDATE`, [record.id]);
  return {
    release: async () => {
      await c.query('ROLLBACK');
      c.release();
    },
  };
}

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(...setup);
  const s = await lodge.p.identity.signUp({
    email: 'owner@cafe.test',
    password: 'a long and memorable passphrase',
    displayName: 'Otieno',
    workspaceName: 'Cafe',
  });
  cafe = { ws: s.tenantId, owner: s.session.user.id };
  await lodge.p.access.settle();
  const { version } = await inCafe<{ version: number }>('metadata.resolved', {});
  await inCafe('metadata.apply', { changeSet: { title: 'Set up', source: 'user', ops: setup }, expectedVersion: version });
  second = await createPlatform({
    schema: { ownerUrl: lodge.t.urls.ownerUrl },
    systemUrl: lodge.t.urls.systemUrl,
    appUrl: lodge.t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-lanes-test-${randomBytes(6).toString('hex')}`,
    },
    clock: lodge.clock,
  });
}, 180_000);
afterAll(async () => {
  await second.close();
  await lodge.close();
});

describe('workflow runs', () => {
  it('of one workspace wait for each other, not for those of another, in any process', async () => {
    const [slow, next] = [await lodge.add(NOTE, { title: 'slow' }), await lodge.add(NOTE, { title: 'next' })];
    const held = await hold(slow);
    const runs = [await start(slow), await start(next)] as const;
    const first = await lodge.p.workflows.take();
    expect(first.taken).toBe(2);

    const theirs = await inCafe<RecordJson>('records.create', { object: NOTE, values: { title: 'coffee' } });
    const { runId } = await inCafe<{ runId: string }>('workflows.start', { workflow: FLOW, recordId: theirs.id });
    const late = await lodge.add(NOTE, { title: 'late' });
    const lateRun = await start(late);
    // The other workspace's run is through while the slow one still waits; the slow workspace's own is not taken yet.
    expect(await lodge.p.workflows.tick()).toEqual({ ran: 1 });
    expect((await inCafe<{ status: string }>('workflows.run', { runId })).status).toBe('completed');
    expect(await second.workflows.tick()).toEqual({ ran: 0 });
    expect(await status(runs[1])).toBe('running');

    await held.release();
    await first.done;
    await lodge.p.workflows.tick();
    expect(await Promise.all([...runs, lateRun].map(status))).toEqual(['completed', 'completed', 'completed']);
    expect((await titles()).filter((t) => String(t).startsWith('after')).sort()).toEqual(['after late', 'after next', 'after slow']);
  });

  it('that lost their hold, or were cancelled, while they waited for their turn are left alone', async () => {
    const [slow, lost, off] = [
      await lodge.add(NOTE, { title: 'slow 2' }),
      await lodge.add(NOTE, { title: 'lost' }),
      await lodge.add(NOTE, { title: 'off' }),
    ];
    const held = await hold(slow);
    const [, lostRun, offRun] = [await start(slow), await start(lost), await start(off)] as const;
    const { done } = await lodge.p.workflows.take();
    await lodge.run('workflows.cancel', { runId: offRun });
    await lodge.t.db.systemDb.updateTable('ew.workflow_runs').set({ lease_until: null }).where('id', '=', lostRun).execute();
    await held.release();
    await done;
    expect(await status(lostRun)).toBe('running');
    expect(await status(offRun)).toBe('cancelled');
    expect(await lodge.p.workflows.tick()).toEqual({ ran: 1 });
    expect(await status(lostRun)).toBe('completed');
    expect((await titles()).filter((t) => t === 'after lost')).toHaveLength(1);
    expect(await titles()).not.toContain('after off');
  });

  it('take turns in a workspace that has many, and stop when the process does', async () => {
    const notes = [];
    for (let i = 0; i < 5; i++) notes.push(await lodge.add(NOTE, { title: `n${String(i)}` }));
    for (const n of notes) await start(n);
    const turn = await lodge.p.workflows.take({ lanes: 1, runs: 3 });
    expect(turn.taken).toBe(3);
    await lodge.p.workflows.settled();
    expect(await lodge.p.workflows.tick()).toEqual({ ran: 2 });
  });
});
