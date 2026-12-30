import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor, FieldProps, ObjectProps } from '@ew/shared/contracts';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { FixedClock } from '@ew/shared/utils';
import { CapacityBook, capacityOf, desiredTables, RecordRepository, syncSchema, type CapacityModel, type ObjectModel } from '../../src';

// ADR 0049: what is taken at the busiest moment of a period, counted under a lock.
const A = '00000000-0000-7000-8000-0000000049a1';
const B = '00000000-0000-7000-8000-0000000049b1';
const me: Actor = { type: 'user', id: '00000000-0000-7000-8000-0000000049c1' };
const ZONE = 'Africa/Nairobi';

const objects: ObjectProps[] = [
  { key: 't.thing', labelSingular: 'Thing', labelPlural: 'Things', titleField: 'name' },
  { key: 't.order', labelSingular: 'Order', labelPlural: 'Orders' },
  {
    key: 't.part',
    labelSingular: 'Part',
    labelPlural: 'Parts',
    capacity: {
      resource: 'thing',
      quantity: 'many',
      from: 'order.first',
      to: 'order.last',
      limit: 'owned',
      while: { field: 'order.status', in: ['firm', 'out'] },
      openWhile: ['out'],
    },
  },
  {
    key: 't.meeting',
    labelSingular: 'Meeting',
    labelPlural: 'Meetings',
    capacity: { resource: 'thing', from: 'starts', to: 'ends', limit: 'owned' },
  },
];
const fields: FieldProps[] = [
  { object: 't.thing', key: 'name', type: 'text', label: 'Name' },
  { object: 't.thing', key: 'owned', type: 'integer', label: 'Owned' },
  { object: 't.order', key: 'first', type: 'date', label: 'First day' },
  { object: 't.order', key: 'last', type: 'date', label: 'Last day' },
  { object: 't.order', key: 'status', type: 'status', label: 'Status' },
  { object: 't.part', key: 'order', type: 'relation', label: 'Order', target: 't.order', parent: true },
  { object: 't.part', key: 'thing', type: 'relation', label: 'Thing', target: 't.thing' },
  { object: 't.part', key: 'many', type: 'integer', label: 'How many' },
  { object: 't.meeting', key: 'thing', type: 'relation', label: 'Room', target: 't.thing' },
  { object: 't.meeting', key: 'starts', type: 'datetime', label: 'Starts' },
  { object: 't.meeting', key: 'ends', type: 'datetime', label: 'Ends' },
];
const tables = desiredTables(objects, fields);
const models = new Map<string, ObjectModel>(
  objects.flatMap((object) => {
    const table = tables.find((x) => x.object === object.key);
    return table ? [[object.key, { object, fields: fields.filter((f) => f.object === object.key), table }] as const] : [];
  }),
);
const model = (key: string): ObjectModel => {
  const m = models.get(`t.${key}`);
  if (!m) throw new Error(`no ${key}`);
  return m;
};
const capacity = (key: string): CapacityModel => {
  const c = capacityOf(models, model(key));
  if (!c) throw new Error(`no capacity on ${key}`);
  return c;
};
const parts = capacity('part');
const meetings = capacity('meeting');

let t: TestDatabase;
let repo: RecordRepository;
let book: CapacityBook;
const add = async (key: string, values: Record<string, unknown>, tenantId = A): Promise<string> =>
  (await repo.create({ tenantId, actor: me }, model(key), values)).id;
const thing = (owned: number, tenantId = A): Promise<string> => add('thing', { name: 'Tent', owned }, tenantId);
/** An order in a status with one part; the ids of both. */
async function order(status: string, first: string | null, last: string | null, thingId: string, many: number, tenantId = A) {
  const id = await add('order', { status, first, last }, tenantId);
  return { id, part: await add('part', { order: id, thing: thingId, many }, tenantId) };
}
const taken = async (id: string, from: string | null, to: string | null, tenantId = A, except?: string): Promise<number | undefined> =>
  (await book.free(tenantId, parts, [id], { from, to }, ZONE, except === undefined ? undefined : { side: 'parent', ids: [except] }))[0]
    ?.taken;

beforeAll(async () => {
  t = await createTestDatabase();
  for (const id of [A, B]) {
    await t.db.provisionTenant(id, id);
    await syncSchema(t.owner, id, tables);
  }
  repo = new RecordRepository(t.db);
  // 01:30 on 10 March in Nairobi, still 9 March in UTC.
  book = new CapacityBook(t.db, new FixedClock(new Date('2027-03-09T22:30:00Z')));
}, 60_000);
afterAll(async () => {
  await t.drop();
});

describe('what is taken in a period', () => {
  it('counts the busiest day, not everything that overlaps', async () => {
    const tent = await thing(10);
    await order('firm', '2027-05-01', '2027-05-02', tent, 6);
    await order('firm', '2027-05-04', '2027-05-05', tent, 5);
    expect(await taken(tent, '2027-05-01', '2027-05-05')).toBe(6);
    await order('firm', '2027-05-02', '2027-05-04', tent, 3);
    expect(await taken(tent, '2027-05-01', '2027-05-05')).toBe(9);
    expect(await taken(tent, '2027-05-03', '2027-05-03')).toBe(3);
    expect(await taken(tent, '2027-05-06', '2027-05-09')).toBe(0);
  });

  it('includes the last day of dates, and ends with a time', async () => {
    const tent = await thing(1);
    await order('firm', '2027-06-01', '2027-06-03', tent, 1);
    expect(await taken(tent, '2027-06-03', '2027-06-04')).toBe(1);
    expect(await taken(tent, '2027-06-04', '2027-06-04')).toBe(0);

    const room = await thing(1);
    await add('meeting', { thing: room, starts: '2027-06-01T09:00:00Z', ends: '2027-06-01T10:00:00Z' });
    const free = async (from: string, to: string) => (await book.free(A, meetings, [room], { from, to }, ZONE))[0]?.free;
    expect(await free('2027-06-01T10:00:00Z', '2027-06-01T11:00:00Z')).toBe(1);
    expect(await free('2027-06-01T09:59:00Z', '2027-06-01T11:00:00Z')).toBe(0);
  });

  it('leaves out what does not count, what was deleted and what one order takes itself', async () => {
    const tent = await thing(10);
    const mine = await order('firm', '2027-07-01', '2027-07-01', tent, 1);
    await order('asked', '2027-07-01', '2027-07-01', tent, 2);
    const gone = await order('firm', '2027-07-01', '2027-07-01', tent, 4);
    await repo.delete({ tenantId: A, actor: me }, model('order'), gone.id, 1);
    expect(await taken(tent, '2027-07-01', '2027-07-01')).toBe(1);
    expect(await taken(tent, '2027-07-01', '2027-07-01', A, mine.id)).toBe(0);
  });

  it('keeps what is still out until it is back, by the day of the workspace', async () => {
    const tent = await thing(3);
    await order('out', '2027-03-01', '2027-03-05', tent, 2);
    await order('firm', '2027-03-01', '2027-03-05', tent, 1);
    expect(await taken(tent, '2027-03-10', '2027-03-10')).toBe(2);
    expect(await taken(tent, '2027-03-11', '2027-03-11')).toBe(0);
  });

  it('goes on without a last day', async () => {
    const tent = await thing(3);
    await order('firm', '2027-08-01', null, tent, 2);
    expect(await taken(tent, '2030-01-01', '2030-01-02')).toBe(2);
    expect(await taken(tent, null, '2027-07-31')).toBe(0);
    expect(await taken(tent, null, null)).toBe(2);
  });

  it('never counts another workspace', async () => {
    const tent = await thing(5);
    await order('firm', '2027-09-01', '2027-09-01', tent, 2);
    const theirs = await thing(5, B);
    await order('firm', '2027-09-01', '2027-09-01', theirs, 3, B);
    expect(await taken(tent, '2027-09-01', '2027-09-01', B)).toBeUndefined();
    expect(await taken(theirs, '2027-09-01', '2027-09-01', B)).toBe(3);
  });
});

describe('taking too much', () => {
  it('names what is short, counting two parts of one order together', async () => {
    const tent = await thing(5);
    await order('firm', '2027-10-01', '2027-10-03', tent, 2);
    const mine = await order('firm', '2027-10-03', '2027-10-04', tent, 2);
    expect(await book.shortages(A, parts, { side: 'parent', ids: [mine.id] }, ZONE)).toBeUndefined();
    const second = await add('part', { order: mine.id, thing: tent, many: 2 });
    const found = {
      period: { from: '2027-10-03', to: '2027-10-04' },
      short: [{ resource: tent, title: 'Tent', limit: 5, wanted: 4, free: 3 }],
    };
    expect(await book.shortages(A, parts, { side: 'parent', ids: [mine.id] }, ZONE)).toEqual(found);
    expect(await book.shortages(A, parts, { side: 'holder', ids: [second] }, ZONE)).toMatchObject({ short: [{ wanted: 2, free: 1 }] });
  });

  it('gives the last one to one of many who save at the same moment', async () => {
    const tent = await thing(3);
    const save = (): Promise<unknown> =>
      t.db.joined(A, { holdEvents: false }, async () => {
        const { id } = await order('firm', '2027-11-01', '2027-11-01', tent, 1);
        if (await book.shortages(A, parts, { side: 'parent', ids: [id] }, ZONE)) throw new Error('none left');
      });
    const saved = await Promise.allSettled(Array.from({ length: 8 }, save));
    expect(saved.filter((s) => s.status === 'fulfilled')).toHaveLength(3);
    expect(await taken(tent, '2027-11-01', '2027-11-01')).toBe(3);
  });

  it('counts a part that is added while its order is becoming firm', async () => {
    const tent = await thing(5);
    const { id } = await order('asked', '2027-12-01', '2027-12-01', tent, 5);
    let firm = (): void => undefined;
    const isFirm = new Promise<void>((done) => (firm = done));
    const confirming = t.db.joined(A, { holdEvents: false }, async () => {
      await repo.update({ tenantId: A, actor: me }, model('order'), id, 1, { status: 'firm' });
      expect(await book.shortages(A, parts, { side: 'parent', ids: [id] }, ZONE)).toBeUndefined();
      firm();
      await new Promise((done) => setTimeout(done, 100));
    });
    await isFirm;
    const adding = t.db.joined(A, { holdEvents: false }, async () => {
      const part = await add('part', { order: id, thing: tent, many: 1 });
      return book.shortages(A, parts, { side: 'holder', ids: [part] }, ZONE);
    });
    expect((await adding)?.short).toMatchObject([{ wanted: 1, free: 0 }]);
    await confirming;
  });
});
