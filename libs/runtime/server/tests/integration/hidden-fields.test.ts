/** Fields a role hides: their values reach its holders through nothing they can ask, and they cannot change them. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { BOOKING, define, field, GUEST, object, openLodge, ROOM, type Lodge, type Person } from './lodge';

const JOB = 'custom.job';
/** Appears in no answer below. */
const SECRET = '7341';
let lodge: Lodge;
let desk: Person;
let clean: Person;
let room: RecordJson;
let guest: RecordJson;
let booking: RecordJson;
const all = { read: 'all', create: true, update: 'all', delete: 'all' };
const kes = (amount: string) => ({ amount, currency: 'KES' });
const get = (o: string, id: string, who?: Person) => lodge.run<RecordJson>('records.get', { object: o, id }, who);

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.run('workspace.update', { locale: { baseCurrency: 'KES' } });
  await lodge.apply(
    object(JOB, 'Job', 'Jobs', 'title'),
    field(JOB, 'title', 'text', 'Job'),
    field(JOB, 'doer', 'person', 'Done by'),
    field(JOB, 'pay', 'integer', 'Pay'),
    define('report:custom.costs', 'report', {
      name: 'Rooms',
      period: 'none',
      datasets: {
        costs: {
          kind: 'groups',
          object: ROOM,
          dimensions: [{ id: 'kind', field: 'kind' }],
          measures: [{ id: 'cost', label: 'Cost', op: 'sum', field: 'cost' }],
        },
        rooms: {
          kind: 'groups',
          object: ROOM,
          dimensions: [{ id: 'kind', field: 'kind' }],
          measures: [{ id: 'n', label: 'Rooms', op: 'count' }],
        },
        list: { kind: 'records', object: ROOM, fields: ['name', 'cost'] },
      },
      elements: [
        { id: 'a', kind: 'table', dataset: 'costs' },
        { id: 'b', kind: 'table', dataset: 'rooms' },
        { id: 'c', kind: 'table', dataset: 'list' },
      ],
    }),
  );
  const { version } = (await lodge.run<{ key: string; version: number }[]>('roles.list')).find((r) => r.key === 'viewer') ?? {};
  expect(version).toBe(1);
  desk = await lodge.staff('Desk', {
    capabilities: ['manageRoles', 'manageViews'],
    objects: { '*': all, [ROOM]: { hide: ['cost'] }, [GUEST]: { hide: ['notes', 'phone'] } },
  });
  clean = await lodge.staff('Cleaner', { objects: { [JOB]: { read: 'all', update: 'all', hide: ['doer', 'pay'] } } });
  room = await lodge.add(ROOM, { name: 'Fig', code: 'F1', kind: 'tent', rate: kes('9000'), cost: kes(SECRET) });
  guest = await lodge.add(GUEST, { name: 'Amina', phone: `+2547${SECRET}0000`, notes: `Owes ${SECRET}` });
  booking = await lodge.add(BOOKING, { reference: 'ML-1', guest: guest.id, room: room.id });
}, 120_000);
afterAll(() => lodge.close());

const silent = (answer: unknown): void => {
  expect(JSON.stringify(answer)).not.toContain(SECRET);
};

describe('a hidden field', () => {
  it('is in no record its reader opens, lists, finds, counts or gets back from a save', async () => {
    const one = await get(ROOM, room.id, desk);
    expect(one.values).toMatchObject({ name: 'Fig', rate: kes('9000') });
    expect('cost' in one.values).toBe(false);
    silent(await lodge.run('records.list', { object: ROOM }, desk));
    silent(await lodge.run('records.list', { object: GUEST }, desk));
    expect(await lodge.run('records.search', { query: SECRET }, desk)).toEqual({ hits: [] });
    expect(await lodge.run('records.search', { query: SECRET })).toMatchObject({ hits: [{ title: 'Amina' }] });
    expect((await lodge.run<{ records: unknown[] }>('records.list', { object: GUEST, search: SECRET }, desk)).records).toEqual([]);
    const saved = await lodge.run<RecordJson>(
      'records.update',
      { object: ROOM, id: room.id, version: 1, values: { rate: kes('9500') } },
      desk,
    );
    silent(saved);
    expect((await get(ROOM, room.id)).values['cost']).toEqual(kes(SECRET));
  });

  it('cannot be asked about by filtering, sorting or grouping', async () => {
    const filter = [{ field: 'cost', op: 'gt', value: '7000' }];
    for (const [name, input] of [
      ['records.list', { object: ROOM, filter }],
      ['records.list', { object: ROOM, sort: [{ field: 'cost', direction: 'asc' }] }],
      ['records.list', { object: ROOM, filter: [{ field: 'kind', op: 'isNull', value: true, or: filter }] }],
      ['records.count', { object: ROOM, filter }],
      ['records.countEach', { object: ROOM, queries: [{ filter }] }],
      ['records.groups', { object: ROOM, groupBy: ['kind'], sums: ['cost'] }],
      ['records.groups', { object: ROOM, groupBy: ['cost'], sums: [] }],
      ['records.groups', { object: ROOM, groupBy: [], sums: [], filter }],
      ['records.groups', { object: BOOKING, groupBy: ['room.cost'], sums: [] }],
      ['records.groups', { object: BOOKING, groupBy: [], sums: [], filter: [{ field: 'room.cost', op: 'gt', value: 1 }] }],
      ['records.groups', { object: ROOM, groupBy: [], sums: [], filter: [{ field: 'kind', op: 'isNull', value: true, or: filter }] }],
    ] as const)
      expect([name, await lodge.refusal(name, input, desk)]).toEqual([name, 'FORBIDDEN']);
  });

  it('is left out of history, and an edit of nothing else is too', async () => {
    const now = await get(ROOM, room.id);
    await lodge.run('records.update', { object: ROOM, id: room.id, version: now.version, values: { cost: kes(`${SECRET}1`) } });
    const seen = await lodge.run<{ action: string }[]>('records.history', { object: ROOM, id: room.id }, desk);
    silent(seen);
    expect(seen.map((h) => h.action)).toEqual(['create', 'update']);
    expect(await lodge.run<unknown[]>('records.history', { object: ROOM, id: room.id })).toHaveLength(3);
  });

  it('is left out of reports, which show the rest and say so', async () => {
    const run = (who?: Person) =>
      lodge.run<{ blocks: { id: string }[]; withheld?: true }>('reports.run', { report: 'report:custom.costs', to: '2026-12-29' }, who);
    const seen = await run(desk);
    silent(seen);
    expect(seen.blocks.map((b) => b.id)).toEqual(['b', 'c']);
    expect(seen.withheld).toBe(true);
    const whole = await run();
    expect(whole.blocks).toHaveLength(3);
    expect(whole.withheld).toBeUndefined();
  });

  it('refuses a document that prints it, and makes one that does not', async () => {
    const layout = (key: string) => define(`document:custom.${key}`, 'document', { name: key, object: ROOM, fields: [{ field: key }] });
    await lodge.apply(layout('cost'), layout('rate'));
    const make = (key: string, who?: Person) => lodge.refusal('documents.render', { document: `document:custom.${key}`, id: room.id }, who);
    expect(await make('cost', desk)).toBe('FORBIDDEN');
    expect(await make('cost')).toBe('OK');
    expect(await make('rate', desk)).toBe('OK');
  });

  it('is left out of recently deleted records', async () => {
    const gone = await lodge.add(ROOM, { name: 'Old', code: 'O1', cost: kes(SECRET) });
    await lodge.run('records.delete', { object: ROOM, id: gone.id, version: 1 }, desk);
    silent(await lodge.run('records.deleted', { object: ROOM }, desk));
    silent(await lodge.run('records.restore', { object: ROOM, id: gone.id, version: 2 }, desk));
  });

  it('cannot be written by its reader, one by one, in bulk or from a file', async () => {
    const now = await get(ROOM, room.id, desk);
    const values = { cost: kes('1') };
    expect(await lodge.refusal('records.update', { object: ROOM, id: room.id, version: now.version, values }, desk)).toBe('FORBIDDEN');
    expect(await lodge.refusal('records.create', { object: ROOM, values: { name: 'X', ...values } }, desk)).toBe('FORBIDDEN');
    expect(await lodge.refusal('records.import', { object: ROOM, rows: [{ name: 'X', cost: '1' }] }, desk)).toBe('FORBIDDEN');
    expect(
      await lodge.refusal('records.import', { object: ROOM, rows: [{ cost: '1' }], match: { field: 'cost', others: 'skip' } }, desk),
    ).toBe('FORBIDDEN');
    const many = await lodge.run<{ changed: number }>(
      'records.changeMany',
      { object: ROOM, ids: [room.id], change: { set: values } },
      desk,
    );
    expect(many.changed).toBe(0);
  });
});

describe('what depends on a hidden field still works', () => {
  it('for whoever changes a record without seeing all of it', async () => {
    const job = await lodge.add(JOB, { title: 'Clean Fig', doer: clean.id, pay: 500 });
    const { records } = await lodge.run<{ records: RecordJson[] }>('records.list', { object: JOB }, clean);
    expect(records.map((r) => r.values)).toEqual([{ title: 'Clean Fig' }]);
    await lodge.run('records.update', { object: JOB, id: job.id, version: 1, values: { title: 'Fig is clean' } }, clean);
    expect((await get(JOB, job.id)).values).toMatchObject({ doer: clean.id, pay: '500' });
  });

  it('for a workflow that someone sets off without seeing what it uses', async () => {
    await lodge.apply(
      define('workflow:custom.pay', 'workflow', {
        name: 'Pay',
        enabled: true,
        trigger: { type: 'recordEvent', object: JOB, event: 'updated', condition: 'record.title = "Done"' },
        steps: [
          { id: 'job', type: 'recordFind', object: JOB, filter: [{ field: 'pay', op: 'gt', value: 1 }] },
          { id: 'raise', type: 'recordUpdate', object: JOB, record: { $formula: 'record.id' }, values: { pay: 900 } },
        ],
      }),
    );
    const job = await lodge.add(JOB, { title: 'Mop', doer: clean.id, pay: 500 });
    await lodge.run('records.update', { object: JOB, id: job.id, version: 1, values: { title: 'Done' } }, clean);
    for (let i = 0; i < 5; i++) {
      await lodge.p.events.relay();
      await lodge.p.workflows.tick();
    }
    expect((await get(JOB, job.id)).values['pay']).toBe('900');
    silent((await get(JOB, job.id, clean)).values);
    // The run is theirs to see, and says how it went, but not what its steps read and wrote.
    type Run = { id: string; status: string; trigger: { record: object }; steps: object[] };
    const [theirs] = await lodge.run<Run[]>('workflows.runs', {}, clean);
    expect(theirs).toMatchObject({
      name: expect.any(String) as string,
      status: 'completed',
      trigger: { record: { title: 'Done' } },
      withheld: true,
    });
    const opened = await lodge.run<Run>('workflows.run', { runId: theirs?.id }, clean);
    expect(opened.steps).toMatchObject([
      { path: 'job', status: 'done', output: null },
      { path: 'raise', status: 'done', output: null },
    ]);
    for (const seen of [theirs, opened]) expect(JSON.stringify({ ...seen, definition: null })).not.toMatch(/"pay":|"500"|"900"/);
    // Whoever builds the workspace sees all of it.
    const whole = await lodge.run<Run>('workflows.run', { runId: theirs?.id });
    expect(JSON.stringify(whole.steps)).toContain('"pay":"900"');
    expect(whole).not.toHaveProperty('withheld');
  });

  it('for a link to a record whose name is hidden, which is shown without it', async () => {
    const role = {
      key: 'role_blind',
      label: 'Blind',
      grants: { objects: { '*': { read: 'all' }, [GUEST]: { hide: ['name', 'notes', 'phone'] } } },
    };
    await lodge.run('roles.define', { role });
    const blind = await lodge.staff('Blind', role.key);
    const id = guest.id;
    expect((await get(BOOKING, booking.id, blind)).values['guest']).toBe(id);
    expect(await lodge.run('records.titles', { object: GUEST, ids: [id] }, blind)).toEqual({
      titles: { [id]: '' },
    });
  });
});

describe('who decides what is hidden', () => {
  it('tells a screen which fields to leave out', async () => {
    expect(await lodge.run('workspace.myAccess', {}, desk)).toMatchObject({ hidden: { [ROOM]: ['cost'], [GUEST]: ['notes', 'phone'] } });
    expect(await lodge.run('workspace.myAccess')).toMatchObject({ hidden: {} });
  });

  it('tells a screen which objects are closed to someone', async () => {
    const access = await lodge.run<{ closed: string[] }>('workspace.myAccess', {}, clean);
    expect(access.closed).toEqual(expect.arrayContaining([ROOM, GUEST, BOOKING]));
    expect(access.closed).not.toContain(JOB);
    expect(await lodge.run('workspace.myAccess', {}, desk)).toMatchObject({ closed: [] });
  });

  it('is not someone it is hidden from', async () => {
    const role = (objects: Record<string, unknown>) => ({ role: { key: 'helper', label: 'Helper', grants: { objects } } });
    expect(await lodge.refusal('roles.define', role({ '*': all }), desk)).toBe('FORBIDDEN');
    const same = { '*': all, [ROOM]: { hide: ['cost'] }, [GUEST]: { hide: ['phone', 'notes'] } };
    expect(await lodge.refusal('roles.define', role(same), desk)).toBe('OK');
  });

  it('counts at once when the role changes', async () => {
    const r = (await lodge.run<{ key: string; label: string; version: number }[]>('roles.list')).find((x) => x.key === 'role_desk');
    await lodge.run('roles.define', { role: { key: 'role_desk', label: 'Desk', grants: { objects: { '*': all } } }, version: r?.version });
    expect('cost' in (await get(ROOM, room.id, desk)).values).toBe(true);
  });
});
