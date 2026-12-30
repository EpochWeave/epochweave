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

describe('sharing out', () => {
  it('goes round the people of a role, run after run and item after item, whoever joins or leaves', async () => {
    const role = 'role_fitter';
    const team = [await lodge.staff('Fitter', { objects: { '*': { read: 'all' } } }), await lodge.staff('Second', role)];
    const order = team.map((t) => t.id).sort();
    await save({ type: 'manual' }, [
      { id: 'who', type: 'share', among: { role }, how: 'turn' },
      log('who.person'),
      { id: 'jobs', type: 'recordFind', object: PART },
      {
        id: 'each',
        type: 'iterator',
        over: { $formula: 'jobs' },
        steps: [{ id: 'next', type: 'share', among: { role }, how: 'turn' }, log('"job " & next.person', 'job')],
      },
    ]);
    for (const name of ['A', 'B', 'C']) await lodge.add(PART, { name });
    await start();
    await start();
    const all = await logs();
    // One each, over two runs; and three items then three more make three each.
    expect(all.filter((t) => !String(t).startsWith('job'))).toEqual(order);
    for (const id of order) expect(all.filter((t) => t === `job ${id}`)).toHaveLength(3);
  });

  it('gives to who has the fewest of what is counted, or to a record of a list', async () => {
    const [bench, ramp] = [await lodge.add(PART, { name: 'Bench' }), await lodge.add(PART, { name: 'Ramp' })];
    await lodge.apply(field(LOG, 'at', 'relation', 'At', { target: PART }), field(LOG, 'closed', 'boolean', 'Closed'));
    await lodge.add(LOG, { text: 'x', at: bench.id });
    for (const text of ['y', 'z']) await lodge.add(LOG, { text, at: ramp.id, closed: true });
    const share = (filter: unknown[]) => [
      { id: 'places', type: 'recordFind', object: PART },
      { id: 'free', type: 'share', among: { list: { $formula: 'places' } }, how: 'fewest', load: { object: LOG, field: 'at', filter } },
      log('"to " & free.name'),
    ];
    await save({ type: 'manual' }, share([]));
    expect(await start()).toMatchObject({ status: 'completed' });
    await save({ type: 'manual' }, share([{ field: 'closed', op: 'neq', value: true }]));
    expect(await start()).toMatchObject({ status: 'completed' });
    expect((await logs()).filter((t) => String(t).startsWith('to'))).toEqual(['to Bench', 'to Ramp']);
  });

  it('says so when there is nobody', async () => {
    await save({ type: 'manual' }, [{ id: 'who', type: 'share', among: { role: 'nobody_yet' }, how: 'turn' }]);
    expect(await start()).toMatchObject({
      status: 'failed',
      error: { message: expect.stringContaining('Nobody has this role') as string },
    });
  });
});

describe('trying a workflow before it is published', () => {
  interface Tried {
    readonly status: string;
    readonly starts: boolean;
    readonly error?: { step?: string; message: string };
    readonly steps: readonly { path: string; status: string; output: unknown; input?: unknown }[];
  }
  const attempt = (trigger: Record<string, unknown>, steps: unknown[], recordIds?: string[], who?: Person): Promise<Tried> =>
    lodge.run<Tried>('workflows.try', { props: { name: 'T', trigger, steps }, ...(recordIds ? { recordIds } : {}) }, who);
  const outputOf = (t: Tried, path: string): unknown => t.steps.find((s) => s.path === path)?.output;

  it('goes through every kind of step, and leaves everything as it was', async () => {
    const part = await lodge.add(PART, { name: 'Pump', stock: 2 });
    const before = [
      await list(PART),
      await list(LOG),
      await lodge.run('workflows.runs', { limit: 200 }),
      await lodge.run('workflows.tasks', {}),
    ];
    const t = await attempt({ type: 'manual', object: PART }, [
      { id: 'ask', type: 'approval', title: 'May we?', assignees: { roles: ['owner'] }, timeout: 'P2D' },
      { id: 'yes', type: 'onlyIf', when: 'ask.decision = "approved"' },
      { id: 'form', type: 'form', title: 'How many?', assignees: { roles: ['owner'] }, fields: [{ key: 'n', label: 'N', type: 'number' }] },
      { id: 'wait', type: 'delay', for: 'P3D' },
      {
        id: 'up',
        type: 'recordUpdate',
        object: PART,
        record: { $formula: 'record.id' },
        values: { stock: { $formula: 'record.stock + form.n' } },
      },
      {
        id: 'again',
        type: 'recordUpdate',
        object: PART,
        record: { $formula: 'record.id' },
        values: { code: { $formula: '"S" & TEXT(up.stock)' } },
      },
      { id: 'made', type: 'recordCreate', object: LOG, values: { text: { $formula: '"on " & TEXT(today)' } } },
      { id: 'gone', type: 'recordDelete', object: LOG, record: { $formula: 'made.id' } },
      { id: 'mail', type: 'sendEmail', connection: 'none', to: 'a@b.test', subject: { $formula: 'again.code' }, text: 'Hi' },
      { id: 'call', type: 'httpRequest', connection: 'none', method: 'POST', path: '/x' },
      { id: 'who', type: 'share', among: { role: 'owner' }, how: 'turn' },
      { id: 'tell', type: 'notify', to: { roles: ['owner'] }, title: 'Done' },
    ]);
    expect(t).toMatchObject({ status: 'completed', starts: true });
    // On the latest of them, and whoever would be told is counted.
    expect(outputOf(t, 'up')).toMatchObject({ id: part.id });
    expect(outputOf(t, 'tell')).toEqual({ told: '1' });
    expect(t.steps.every((s) => s.status === 'done')).toBe(true);
    // Later steps see what earlier ones would have saved, and the days that would have passed.
    expect(outputOf(t, 'again')).toMatchObject({ id: part.id, name: 'Pump', stock: '3', code: 'S3' });
    const day = new Date(lodge.clock.now().getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
    expect(JSON.stringify(outputOf(t, 'made'))).toContain(day.slice(0, 4));
    expect(t.steps.find((s) => s.path === 'mail')?.input).toMatchObject({ subject: 'S3' });
    await settle();
    expect([
      await list(PART),
      await list(LOG),
      await lodge.run('workflows.runs', { limit: 200 }),
      await lodge.run('workflows.tasks', {}),
    ]).toEqual(before);
  });

  it('stops where a real run would, and says why', async () => {
    await lodge.apply(object('custom.test', 'Test', 'Tests', 'grade'), field('custom.test', 'grade', 'text', 'Grade', { required: true }));
    const steps = [log('"no grade"')];
    expect(await attempt({ type: 'manual' }, [{ id: 'log', type: 'recordCreate', object: 'custom.test', values: {} }])).toMatchObject({
      status: 'failed',
      error: { step: 'log', message: 'Grade is required' },
    });
    const part = await lodge.add(PART, { name: 'Belt', stock: 9 });
    const low = { type: 'recordEvent', object: PART, event: 'created', condition: 'record.stock < 5' };
    expect(await attempt(low, steps, [part.id])).toMatchObject({ status: 'completed', starts: false, steps: [] });
    expect(await attempt({ type: 'manual' }, [{ id: 'bad', type: 'fail', message: 'Wrong day' }])).toMatchObject({
      error: { step: 'bad', message: 'Wrong day' },
    });
    await clear(PART);
    expect(await lodge.refusal('workflows.try', { props: { name: 'T', trigger: low, steps } })).toBe('NOT_FOUND');
  });

  it('is for those who may change workflows', async () => {
    const props = { name: 'T', trigger: { type: 'manual' }, steps: [log('"x"')] };
    expect(await lodge.refusal('workflows.try', { props }, desk)).toBe('FORBIDDEN');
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

describe('filters where one of several things may hold', () => {
  const lowOrNoCode = { field: 'stock', op: 'lt', value: 5, or: [{ field: 'code', op: 'isNull', value: true }] };
  const names = async (filter: unknown[], who?: Person): Promise<unknown[]> =>
    (await lodge.run<{ records: RecordJson[] }>('records.list', { object: PART, filter }, who)).records.map((r) => r.values['name']).sort();
  beforeEach(async () => {
    for (const values of [
      { name: 'Belt', code: 'B', stock: 2 },
      { name: 'Bulb', stock: 40 },
      { name: 'Pump', code: 'P', stock: 9 },
      { name: 'Wire', stock: 1 },
    ])
      await lodge.add(PART, values);
  });

  it('lets through what meets one, while every other filter must hold too', async () => {
    expect(await names([lowOrNoCode])).toEqual(['Belt', 'Bulb', 'Wire']);
    expect(await names([lowOrNoCode, { field: 'name', op: 'contains', value: 'b' }])).toEqual(['Belt', 'Bulb']);
    expect(await names([{ field: 'stock', op: 'gt', value: 5 }, lowOrNoCode])).toEqual(['Bulb']);
    expect(await lodge.run('records.count', { object: PART, filter: [lowOrNoCode] })).toMatchObject({ total: 3 });
    expect(await lodge.run('records.countEach', { object: PART, queries: [{ filter: [lowOrNoCode] }, {}] })).toEqual({ counts: [3, 4] });
    expect(await lodge.run('records.groups', { object: PART, groupBy: [], sums: ['stock'], filter: [lowOrNoCode] })).toMatchObject({
      rows: [{ count: 3, sums: { stock: '43' } }],
    });
  });

  it('never shows more than the person may read', async () => {
    const own = await lodge.staff('Own', { objects: { '*': { read: 'own', create: true, update: 'own' } } });
    await lodge.add(PART, { name: 'Mine', stock: 1 }, own);
    expect(await names([lowOrNoCode], own)).toEqual(['Mine']);
  });

  it('finds, adds up and counts by them in a workflow, with values from its data', async () => {
    const either = [
      { field: 'stock', op: 'lt', value: { $formula: '2 + 3' }, or: [{ field: 'name', op: 'eq', value: { $formula: '"Pu" & "mp"' } }] },
    ];
    await save({ type: 'manual' }, [
      { id: 'found', type: 'recordFind', object: PART, filter: either },
      { id: 'totals', type: 'recordGroups', object: PART, groupBy: [], sums: ['stock'], filter: either },
      log('TEXT(COUNT(found)) & " " & TEXT(FIRST(totals).stock)'),
    ]);
    expect(await start()).toMatchObject({ status: 'completed' });
    expect(await logs()).toEqual(['3 12']);
    await expect(
      save({ type: 'manual' }, [
        {
          id: 'found',
          type: 'recordFind',
          object: PART,
          filter: [{ field: 'stock', op: 'lt', value: 1, or: [{ field: 'nope', op: 'eq', value: 1 }] }],
        },
      ]),
    ).rejects.toThrow();
  });
});
