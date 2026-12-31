/** A workspace whose setup does not load (a module it needs is gone) does not keep the others from their turn. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { define, field, object, openLodge, type Lodge } from './lodge';

const JOB = 'custom.job';
let lodge: Lodge;
let ws: string;
let owner: string;
const run = <T>(name: string, input: unknown = {}): Promise<T> => {
  const actor = { type: 'user' as const, id: owner };
  const ctx: CommandContext = { tenantId: ws, actor, access: lodge.p.access.for(ws, actor) };
  return lodge.p.bus.execute(ctx, name, input) as Promise<T>;
};
const setup = [
  object(JOB, 'Job', 'Jobs', 'title'),
  field(JOB, 'title', 'text', 'Job'),
  field(JOB, 'due', 'date', 'Due', { remind: 1 }),
  define('workflow:custom.daily', 'workflow', {
    name: 'Daily',
    enabled: true,
    trigger: { type: 'schedule', cron: '0 8 * * *' },
    steps: [{ id: 'note', type: 'recordCreate', object: JOB, values: { title: 'From the schedule' } }],
  }),
];

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(...setup);
  const s = await lodge.p.identity.signUp({
    email: 'owner@cafe.test',
    password: 'a long and memorable passphrase',
    displayName: 'Otieno',
    workspaceName: 'Cafe',
  });
  [ws, owner] = [s.tenantId, s.session.user.id];
  await lodge.p.access.settle();
  const { version } = await run<{ version: number }>('metadata.resolved');
  await run('metadata.apply', { expectedVersion: version, changeSet: { title: 'Set up', source: 'user', ops: setup } });
  await lodge.p.triggers.heal();
  // The older workspace comes first in every list, and is the one that breaks.
  await lodge.t.owner.query(
    `UPDATE ew.workspace_metadata SET version = version + 1, requested = '["accounting@0.0.1"]' WHERE tenant_id = $1`,
    [lodge.ws],
  );
  await lodge.t.owner.query(
    `INSERT INTO ew.metadata_versions SELECT (v).* FROM (
       SELECT jsonb_populate_record(m, jsonb_build_object('version', m.version + 1)) AS v
         FROM ew.metadata_versions m WHERE tenant_id = $1 ORDER BY version DESC LIMIT 1) x`,
    [lodge.ws],
  );
}, 120_000);
afterAll(() => lodge.close());

it('does not stop the schedules, reminders or trigger syncs of others, and is still reported', async () => {
  await expect(lodge.run('metadata.resolved')).rejects.toThrow('accounting');
  await run('records.create', { object: JOB, values: { title: 'Roof', due: '2026-12-31' } });
  await lodge.t.owner.query('DELETE FROM ew.workflow_trigger_sync WHERE tenant_id = $1', [ws]);
  lodge.clock.set(new Date('2026-12-30T09:00:00Z'));

  await expect(lodge.p.triggers.heal()).rejects.toThrow('accounting');
  const { rows } = await lodge.t.owner.query('SELECT 1 FROM ew.workflow_trigger_sync WHERE tenant_id = $1', [ws]);
  expect(rows).toHaveLength(1);

  await expect(lodge.p.triggers.fire()).rejects.toThrow('accounting');
  await lodge.p.workflows.tick();
  const { records } = await run<{ records: { values: { title: string } }[] }>('records.list', { object: JOB });
  expect(records.map((r) => r.values.title).sort()).toEqual(['From the schedule', 'Roof']);
  // Its own schedule waits a little and does not come first again.
  expect(await lodge.p.triggers.fire()).toBe(0);

  await expect(lodge.p.remind()).rejects.toThrow('accounting');
  const { items } = await run<{ items: { title: string }[] }>('notifications.list');
  expect(items.map((i) => i.title)).toEqual(expect.arrayContaining([expect.stringContaining('Roof')]));
});
