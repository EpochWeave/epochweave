/** A failed workflow run is tried again from the step that failed, and what was done is not done twice. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { define, field, object, openLodge, type Lodge, type Person } from './lodge';

const JOB = 'custom.job';
const LOG = 'custom.log';
let lodge: Lodge;
let desk: Person;
let other: Person;
interface Run {
  readonly id: string;
  readonly status: string;
  readonly error?: { message: string; step?: string };
}

const save = (steps: unknown[], more: Record<string, unknown> = {}): Promise<void> =>
  lodge.apply(
    define('workflow:custom.w', 'workflow', { name: 'W', enabled: true, trigger: { type: 'manual', object: JOB }, steps, ...more }),
  );
const work = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await lodge.p.workflows.tick();
};
const start = async (job: string, who?: Person): Promise<Run> => {
  const { runId } = await lodge.run<{ runId: string }>('workflows.start', { workflow: 'workflow:custom.w', recordId: job }, who);
  await work();
  return lodge.run<Run>('workflows.run', { runId }, who);
};
const again = async (run: Run): Promise<Run & { latest: boolean }> => {
  const { latest } = await lodge.run<{ latest: boolean }>('workflows.retry', { runId: run.id });
  await work();
  return { ...(await lodge.run<Run>('workflows.run', { runId: run.id })), latest };
};
const logs = async (): Promise<unknown[]> =>
  (await lodge.run<{ records: RecordJson[] }>('records.list', { object: LOG })).records.map((r) => r.values['title']);
const note = { id: 'note', type: 'recordCreate', object: LOG, values: { title: { $formula: 'record.title' } } };
const finish = { id: 'finish', type: 'recordUpdate', object: JOB, record: { $formula: 'record.id' }, values: { cost: 5 } };

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(
    object(JOB, 'Job', 'Jobs', 'title'),
    field(JOB, 'title', 'text', 'Job'),
    field(JOB, 'cost', 'integer', 'Cost'),
    object(LOG, 'Log', 'Logs', 'title'),
    field(LOG, 'title', 'text', 'Title'),
  );
  const all = { read: 'all', create: true, update: 'all' };
  desk = await lodge.staff('Desk', { objects: { '*': all } });
  other = await lodge.staff('Other', { objects: { '*': all } });
}, 120_000);
afterAll(() => lodge.close());

describe('trying a failed run again', () => {
  it('goes on from the step that failed, with the workflow as it was put right', async () => {
    await save([note, { id: 'stop', type: 'fail', message: 'Wrong address' }, finish]);
    const job = await lodge.add(JOB, { title: 'Fig' });
    const failed = await start(job.id, desk);
    expect(failed).toMatchObject({ status: 'failed', error: { message: 'Wrong address', step: 'stop' } });
    // Nothing was put right: the same step fails the same way, and nothing before it is done twice.
    expect(await again(failed)).toMatchObject({ status: 'failed', latest: false });
    expect(await logs()).toEqual(['Fig']);

    await save([note, { id: 'stop', type: 'delay', for: 'PT0S' }, finish]);
    expect(await again(failed)).toMatchObject({ status: 'completed', latest: true });
    expect(await logs()).toEqual(['Fig']);
    const done = await lodge.run<RecordJson>('records.get', { object: JOB, id: job.id });
    expect(done.values['cost']).toBe('5');
    // It still acts for whoever started it, not for whoever tried again.
    expect(done.updatedBy).toMatchObject({ type: 'user', id: desk.id });
    expect(await lodge.refusal('workflows.retry', { runId: failed.id })).toBe('CONFLICT');
  });

  it('keeps the steps it started with when what it finished is gone from the workflow', async () => {
    await save([
      { ...note, id: 'first' },
      { id: 'stop', type: 'fail', message: 'No' },
    ]);
    const failed = await start((await lodge.add(JOB, { title: 'Oak' })).id);
    await save([{ ...note, id: 'renamed' }, finish]);
    expect(await again(failed)).toMatchObject({ status: 'failed', latest: false, error: { message: 'No' } });
    expect((await logs()).filter((t) => t === 'Oak')).toHaveLength(1);
  });

  it('does only the rest of a list it was half way through', async () => {
    await lodge.add(JOB, { title: 'A' });
    const find = { id: 'jobs', type: 'recordFind', object: JOB, filter: [{ field: 'title', op: 'in', value: ['A', 'B'] }] };
    await lodge.add(JOB, { title: 'B' });
    const each = (stop: Record<string, unknown>) => ({
      id: 'each',
      type: 'iterator',
      over: { $formula: 'jobs' },
      steps: [
        { id: 'log', type: 'recordCreate', object: LOG, values: { title: { $formula: '"each " & item.title' } } },
        { id: 'check', type: 'branch', branches: [{ when: 'item.title = "B"', steps: [stop] }] },
      ],
    });
    await save([find, each({ id: 'stop', type: 'fail', message: 'Not B' })]);
    const failed = await start((await lodge.add(JOB, { title: 'Start' })).id);
    expect(failed.error).toMatchObject({ message: 'Not B' });
    await save([find, each({ id: 'stop', type: 'delay', for: 'PT0S' })]);
    expect(await again(failed)).toMatchObject({ status: 'completed', latest: true });
    expect((await logs()).filter((t) => String(t).startsWith('each')).sort()).toEqual(['each A', 'each B']);
  });

  it('asks again what nobody answered in time', async () => {
    const ask = { id: 'ask', type: 'approval', title: 'May we?', assignees: { roles: ['owner'] }, timeout: 'PT1H', onTimeout: 'fail' };
    await save([ask, finish]);
    const job = await lodge.add(JOB, { title: 'Late' });
    const waiting = await start(job.id, desk);
    lodge.clock.advance(2 * 3_600_000);
    await work();
    const late = await lodge.run<Run>('workflows.run', { runId: waiting.id });
    expect(late).toMatchObject({ status: 'failed' });
    expect(await again(late)).toMatchObject({ status: 'waiting' });
    const [task] = await lodge.run<{ id: string; status: string }[]>('workflows.tasks', {});
    expect(task).toMatchObject({ title: 'May we?', status: 'open' });
    await lodge.run('workflows.answer', { taskId: task?.id, decision: 'approved' });
    await work();
    expect((await lodge.run<Run>('workflows.run', { runId: waiting.id })).status).toBe('completed');
  });

  it('is for whoever started it or looks after workflows', async () => {
    await save([{ id: 'stop', type: 'fail', message: 'No' }]);
    const failed = await start((await lodge.add(JOB, { title: 'Mine' })).id, desk);
    expect(await lodge.refusal('workflows.retry', { runId: failed.id }, other)).toBe('NOT_FOUND');
    expect(await lodge.refusal('workflows.retry', { runId: failed.id }, desk)).toBe('OK');
  });
});
