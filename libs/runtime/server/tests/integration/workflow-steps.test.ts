/** Steps that change records by what they hold, that decide whether to go on, and starts that watch or take many. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { define, field, object, openLodge, type Lodge, type Person } from './lodge';

const PART = 'custom.part';
const LOG = 'custom.log';
let lodge: Lodge;
let desk: Person;
interface Run {
  readonly status: string;
  readonly error?: { message: string };
}

const save = (trigger: Record<string, unknown>, steps: unknown[]): Promise<void> =>
  lodge.apply(define('workflow:custom.w', 'workflow', { name: 'W', enabled: true, trigger, steps }));
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) {
    const r = await lodge.p.events.relay();
    const w = await lodge.p.workflows.tick();
    if (r.published + r.handled === 0 && w.ran === 0) return;
  }
};
const start = async (input: Record<string, unknown> = {}, who?: Person): Promise<Run & { runs: number }> => {
  const { runId, runs } = await lodge.run<{ runId: string; runs: number }>(
    'workflows.start',
    { workflow: 'workflow:custom.w', ...input },
    who,
  );
  await settle();
  return { ...(await lodge.run<Run>('workflows.run', { runId }, who)), runs };
};
const list = async (of: string): Promise<RecordJson[]> =>
  (await lodge.run<{ records: RecordJson[] }>('records.list', { object: of, limit: 200 })).records;
const logs = async (): Promise<unknown[]> => (await list(LOG)).map((r) => r.values['text']).sort();
const log = (formula: string, id = 'log') => ({ id, type: 'recordCreate', object: LOG, values: { text: { $formula: formula } } });
const clear = async (of: string): Promise<void> => {
  for (const r of await list(of)) await lodge.run('records.delete', { object: of, id: r.id, version: r.version });
};

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(
    object(PART, 'Part', 'Parts', 'name'),
    field(PART, 'name', 'text', 'Name'),
    field(PART, 'code', 'text', 'Code'),
    field(PART, 'stock', 'integer', 'In stock'),
    object(LOG, 'Log', 'Logs', 'text'),
    field(LOG, 'text', 'text', 'Text'),
  );
  desk = await lodge.staff('Desk', { objects: { '*': { read: 'all', create: true, update: 'all' } } });
}, 120_000);
afterAll(() => lodge.close());
beforeEach(async () => {
  await save({ type: 'manual' }, [{ id: 'wait', type: 'delay', for: 'PT0S' }]);
  await clear(PART);
  await clear(LOG);
  await settle();
});

describe('creating or updating a record', () => {
  const upsert = (values: Record<string, unknown>) => ({ id: 'part', type: 'recordUpsert', object: PART, match: 'code', values });

  it('makes it once, changes it after that, and says which it was about', async () => {
    await save({ type: 'manual' }, [upsert({ code: 'OF-1', name: 'Oil filter' }), log('part.name & " " & part.code')]);
    expect(await start()).toMatchObject({ status: 'completed' });
    await save({ type: 'manual' }, [upsert({ code: 'OF-1', stock: 4 }), log('part.name & " " & TEXT(part.stock)')]);
    expect(await start()).toMatchObject({ status: 'completed' });
    expect((await list(PART)).map((r) => r.values)).toEqual([expect.objectContaining({ code: 'OF-1', name: 'Oil filter', stock: '4' })]);
    expect(await logs()).toEqual(['Oil filter 4', 'Oil filter OF-1']);
  });

  it('does not guess between two, nor match by nothing', async () => {
    await lodge.add(PART, { code: 'X', name: 'One' });
    await lodge.add(PART, { code: 'X', name: 'Two' });
    await save({ type: 'manual' }, [upsert({ code: 'X', stock: 9 })]);
    expect(await start()).toMatchObject({
      status: 'failed',
      error: { message: expect.stringContaining('More than one record has this Code') as string },
    });
    await save({ type: 'manual' }, [upsert({ code: { $formula: 'NULL & NULL' }, stock: 9 })]);
    expect((await start()).status).toBe('failed');
    expect((await list(PART)).map((r) => r.values['stock'])).toEqual([null, null]);
  });
});

describe('deleting a record', () => {
  it('takes it away, and later steps still know what it held', async () => {
    const part = await lodge.add(PART, { code: 'OLD', name: 'Old hose' });
    await save({ type: 'manual', object: PART }, [
      { id: 'gone', type: 'recordDelete', object: PART, record: { $formula: 'record.id' } },
      log('"Deleted " & gone.name'),
    ]);
    // Only for who may delete it.
    expect(await start({ recordId: part.id }, desk)).toMatchObject({ status: 'failed' });
    expect(await list(PART)).toHaveLength(1);
    expect(await start({ recordId: part.id })).toMatchObject({ status: 'completed' });
    expect(await list(PART)).toEqual([]);
    expect(await logs()).toEqual(['Deleted Old hose']);
  });
});

describe('going on only when', () => {
  it('leaves out the rest of its own list of steps, and nothing else', async () => {
    for (const [name, stock] of [
      ['Belt', 0],
      ['Bulb', 7],
      ['Fuse', 2],
    ] as const)
      await lodge.add(PART, { name, stock });
    await save({ type: 'manual' }, [
      { id: 'parts', type: 'recordFind', object: PART, sort: [{ field: 'stock', direction: 'desc' }] },
      {
        id: 'each',
        type: 'iterator',
        over: { $formula: 'parts' },
        steps: [{ id: 'low', type: 'onlyIf', when: 'item.stock < 5' }, log('"Order " & item.name')],
      },
      log('"Most: " & FIRST(parts).name', 'most'),
      { id: 'never', type: 'onlyIf', when: 'COUNT(parts) > 100' },
      log('"Not reached"', 'last'),
    ]);
    expect(await start()).toMatchObject({ status: 'completed' });
    expect(await logs()).toEqual(['Most: Bulb', 'Order Belt', 'Order Fuse']);
  });
});

describe('what starts a workflow', () => {
  it('is a record created or updated, and of its changes only those in the fields it watches', async () => {
    await save({ type: 'recordEvent', object: PART, event: 'saved', fields: ['stock'] }, [
      log('record.name & " " & IF(ISBLANK(record.stock), "none", TEXT(record.stock))'),
    ]);
    const part = await lodge.add(PART, { name: 'Wiper' });
    await settle();
    const renamed = await lodge.run<RecordJson>('records.update', {
      object: PART,
      id: part.id,
      version: part.version,
      values: { name: 'Wiper blade' },
    });
    await settle();
    await lodge.run('records.update', { object: PART, id: part.id, version: renamed.version, values: { stock: 3 } });
    await settle();
    expect(await logs()).toEqual(['Wiper blade 3', 'Wiper none']);
  });

  it('is someone who runs it on many: once for each, or once for all', async () => {
    const ids = [];
    for (const name of ['A', 'B', 'C']) ids.push((await lodge.add(PART, { name })).id);
    await save({ type: 'manual', object: PART }, [log('record.name')]);
    expect(await start({ recordIds: [...ids, ids[0]] })).toMatchObject({ runs: 3 });
    expect(await logs()).toEqual(['A', 'B', 'C']);
    await save({ type: 'manual', object: PART, many: true }, [
      log('TEXT(COUNT(records)) & " by " & IF(startedBy = "' + desk.id + '", "the desk", "another")'),
    ]);
    expect(await start({ recordIds: ids }, desk)).toMatchObject({ runs: 1, status: 'completed' });
    expect(await logs()).toContain('3 by the desk');
    // One that is gone starts nothing at all.
    await clear(LOG);
    const missing = '0190f5a2-0000-7000-8000-00000000dead';
    expect(await lodge.refusal('workflows.start', { workflow: 'workflow:custom.w', recordIds: [ids[0], missing] })).toBe('NOT_FOUND');
    expect(await lodge.refusal('workflows.start', { workflow: 'workflow:custom.w' })).toBe('VALIDATION_FAILED');
    expect(await logs()).toEqual([]);
  });
});

describe('what a workflow says before it is published', () => {
  it('names what does not fit in the new steps', async () => {
    const refused = (trigger: Record<string, unknown>, step: Record<string, unknown>): Promise<string> =>
      save(trigger, [{ id: 's', ...step }]).then(
        () => 'OK',
        (e: unknown) => JSON.stringify((e as { details?: unknown }).details),
      );
    const manual = { type: 'manual' };
    expect(await refused(manual, { type: 'recordUpsert', object: PART, match: 'colour', values: {} })).toContain('finds the record by');
    expect(await refused(manual, { type: 'recordUpsert', object: PART, match: 'code', values: { name: 'x' } })).toContain(
      'needs a value for it',
    );
    expect(await refused(manual, { type: 'recordFind', object: PART, sort: [{ field: 'nope', direction: 'asc' }] })).toContain('sorts by');
    expect(await refused(manual, { type: 'onlyIf', when: '1 + 1' })).toContain('true or false');
    expect(
      await refused({ type: 'recordEvent', object: PART, event: 'saved', fields: ['nope'] }, { type: 'delay', for: 'PT1H' }),
    ).toContain('watches');
  });
});
