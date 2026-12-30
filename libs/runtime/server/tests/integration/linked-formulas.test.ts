/** A workflow's formulas read the records that a record links to, with the rights of whom the run acts for. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { define, field, object, openLodge, type Lodge, type Person } from './lodge';

const OWNER = 'custom.holder';
const CAR = 'custom.car';
const JOB = 'custom.job';
const NOTE = 'custom.note';
let lodge: Lodge;
let desk: Person;
let blind: Person;
interface Run {
  readonly id: string;
  readonly status: string;
  readonly error?: { message: string };
}

const save = (trigger: Record<string, unknown>, steps: unknown[]): Promise<void> =>
  lodge.apply(define('workflow:custom.w', 'workflow', { name: 'W', enabled: true, trigger, steps }));
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) {
    const r = await lodge.p.events.relay();
    const w = await lodge.p.workflows.tick();
    if (r.published + r.handled === 0 && w.ran === 0) return;
  }
};
const start = async (recordId: string, who?: Person): Promise<Run> => {
  const { runId } = await lodge.run<{ runId: string }>('workflows.start', { workflow: 'workflow:custom.w', recordId }, who);
  await settle();
  return lodge.run<Run>('workflows.run', { runId }, who);
};
const notes = async (): Promise<unknown[]> =>
  (await lodge.run<{ records: RecordJson[] }>('records.list', { object: NOTE, limit: 200 })).records.map((r) => r.values['text']).sort();
const note = (formula: string) => ({ id: 'note', type: 'recordCreate', object: NOTE, values: { text: { $formula: formula } } });

let amina: RecordJson;
let car: RecordJson;
beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(
    object(OWNER, 'Holder', 'Holders', 'name'),
    field(OWNER, 'name', 'text', 'Name'),
    field(OWNER, 'vip', 'boolean', 'VIP'),
    object(CAR, 'Car', 'Cars', 'plate'),
    field(CAR, 'plate', 'text', 'Plate'),
    field(CAR, 'holder', 'relation', 'Holder', { target: OWNER }),
    object(JOB, 'Job', 'Jobs', 'title'),
    field(JOB, 'title', 'text', 'Title'),
    field(JOB, 'car', 'relation', 'Car', { target: CAR }),
    object(NOTE, 'Note', 'Notes', 'text'),
    field(NOTE, 'text', 'text', 'Text'),
  );
  const all = { read: 'all', create: true, update: 'all' };
  desk = await lodge.staff('Desk', { objects: { '*': all } });
  blind = await lodge.staff('Blind', { objects: { [JOB]: all, [NOTE]: all } });
  amina = await lodge.add(OWNER, { name: 'Amina', vip: true });
  car = await lodge.add(CAR, { plate: 'KDA 1', holder: amina.id });
}, 120_000);
afterAll(() => lodge.close());

describe('formulas that read a linked record', () => {
  it('starts on what the link says, and reads links of links, in a list too', async () => {
    const other = await lodge.add(CAR, { plate: 'KDB 2', holder: (await lodge.add(OWNER, { name: 'Brian', vip: false })).id });
    await save({ type: 'recordEvent', object: JOB, event: 'created', condition: 'record.car.holder.vip = true' }, [
      { id: 'jobs', type: 'recordFind', object: JOB, filter: [{ field: 'car', op: 'eq', value: { $formula: 'record.car' } }] },
      {
        id: 'each',
        type: 'iterator',
        over: { $formula: 'jobs' },
        steps: [note('item.title & " for " & item.car.holder.name & ", " & record.car.plate')],
      },
    ]);
    await lodge.add(JOB, { title: 'No car' });
    await lodge.add(JOB, { title: 'Oil', car: other.id });
    await lodge.add(JOB, { title: 'Tyres', car: car.id });
    await settle();
    expect(await notes()).toEqual(['Tyres for Amina, KDA 1']);
  });

  it('gives nothing for an empty link or a record that is gone', async () => {
    const gone = await lodge.add(CAR, { plate: 'KDC 3' });
    const job = await lodge.add(JOB, { title: 'Later', car: gone.id });
    await save({ type: 'manual', object: JOB }, [
      note('COALESCE(record.car.plate, "no plate") & "/" & COALESCE(record.car.holder.name, "nobody")'),
    ]);
    expect(await start((await lodge.add(JOB, { title: 'Bare' })).id)).toMatchObject({ status: 'completed' });
    expect(await start(job.id)).toMatchObject({ status: 'completed' });
    expect(await notes()).toEqual(expect.arrayContaining(['no plate/nobody', 'KDC 3/nobody']));
  });

  it('reads no more than the person it acts for may', async () => {
    const job = await lodge.add(JOB, { title: 'Secret', car: car.id });
    await save({ type: 'manual', object: JOB }, [note('"seen " & COALESCE(record.car.plate, "nothing")')]);
    expect(await start(job.id, blind)).toMatchObject({ status: 'completed' });
    expect((await notes()).filter((t) => String(t).startsWith('seen'))).toEqual(['seen nothing']);
    expect(await start(job.id, desk)).toMatchObject({ status: 'completed' });
    expect(await notes()).toContain('seen KDA 1');
  });
});

describe('finding records', () => {
  it('stops rather than act on part of a list, unless told how many to take', async () => {
    const job = await lodge.add(JOB, { title: 'Many' });
    for (let i = 0; i < 101; i++) await lodge.add(NOTE, { text: `bulk ${String(i)}` });
    const find = (more: Record<string, unknown> = {}) => [
      { id: 'found', type: 'recordFind', object: NOTE, filter: [{ field: 'text', op: 'contains', value: 'bulk' }], ...more },
      note('"counted " & TEXT(COUNT(found))'),
    ];
    await save({ type: 'manual', object: JOB }, find());
    expect(await start(job.id)).toMatchObject({
      status: 'failed',
      error: { message: 'More than 100 records match; narrow the search, or say how many to take' },
    });
    await save({ type: 'manual', object: JOB }, find({ limit: 3 }));
    expect(await start(job.id)).toMatchObject({ status: 'completed' });
    expect(await notes()).toContain('counted 3');
  });
});
