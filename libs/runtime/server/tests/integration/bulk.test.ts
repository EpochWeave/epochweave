/** The same change to many records: each by its own rights and rules, and none held back by another. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { PLATFORM_MIGRATIONS } from '@ew/platform/tenancy';
import { BOOKING, define, field, GUEST, object, openLodge, ROOM, type Lodge } from './lodge';

interface Outcome {
  readonly changed: number;
  readonly refused: readonly { id: string; title: string; message: string }[];
}
let lodge: Lodge;
beforeAll(async () => {
  lodge = await openLodge();
}, 120_000);
afterAll(() => lodge.close());
const many = (object: string, ids: readonly string[], change: unknown, who?: Parameters<Lodge['run']>[2]): Promise<Outcome> =>
  lodge.run<Outcome>('records.changeMany', { object, ids, change }, who);
const get = (object: string, id: string): Promise<RecordJson> => lodge.run('records.get', { object, id });

describe('changing many records', () => {
  it('sets a field on each, with its own history', async () => {
    const rooms = [];
    for (const name of ['Fig', 'Olive', 'Baobab']) rooms.push((await lodge.add(ROOM, { name, kind: 'tent' })).id);
    expect(await many(ROOM, [...rooms, rooms[0] ?? ''], { set: { kind: 'cottage' } })).toEqual({ changed: 3, refused: [] });
    expect((await get(ROOM, rooms[2] ?? '')).values['kind']).toBe('cottage');
    const history = await lodge.run<unknown[]>('records.history', { object: ROOM, id: rooms[1] });
    expect(history).toHaveLength(2);
  });

  it('moves those that can go there, and says why the others stay', async () => {
    const [one, two, left] = [
      await lodge.add(BOOKING, { reference: 'B-1' }),
      await lodge.add(BOOKING, { reference: 'B-2' }),
      await lodge.add(BOOKING, { reference: 'B-3' }),
    ];
    for (const event of ['confirm', 'leave']) {
      const now = await get(BOOKING, left.id);
      await lodge.run('records.transition', { object: BOOKING, id: left.id, version: now.version, event });
    }
    const out = await many(BOOKING, [one.id, two.id, left.id], { moveTo: { field: 'stage', stage: 'confirmed' } });
    expect(out.changed).toBe(2);
    expect(out.refused).toEqual([{ id: left.id, title: 'B-3', message: 'It cannot go there from its stage' }]);
    // Already there: nothing to do, and nothing to complain about.
    expect(await many(BOOKING, [one.id], { moveTo: { field: 'stage', stage: 'confirmed' } })).toEqual({ changed: 1, refused: [] });
  });

  it('keeps to what each person may do', async () => {
    const desk = await lodge.staff('Desk', { objects: { [GUEST]: { read: 'all', create: true, update: 'own' } } });
    const theirs = await lodge.add(GUEST, { name: 'Of the owner' });
    const own = await lodge.add(GUEST, { name: 'Of the desk' }, desk);
    await lodge.p.access.settle();
    const out = await many(GUEST, [theirs.id, own.id], { set: { notes: 'VIP' } }, desk);
    expect([out.changed, out.refused.map((r) => r.title)]).toEqual([1, ['Of the owner']]);
    const deleted = await lodge.run<Outcome>('records.deleteMany', { object: GUEST, ids: [own.id] }, desk);
    expect(deleted.changed).toBe(0);
    expect((await get(GUEST, theirs.id)).values['notes']).toBeNull();
  });

  it('refuses a value none of them can have, and more than it can do at once', async () => {
    const guest = await lodge.add(GUEST, { name: 'Omar' });
    expect((await many(GUEST, [guest.id], { set: { nothing: 1 } })).refused).toHaveLength(1);
    const lots = Array.from({ length: 101 }, () => crypto.randomUUID());
    expect(await lodge.refusal('records.changeMany', { object: GUEST, ids: lots, change: { set: { notes: 'x' } } })).toBe(
      'VALIDATION_FAILED',
    );
    expect(await lodge.refusal('records.changeMany', { object: 'custom.none', ids: [guest.id], change: { set: {} } })).toBe('NOT_FOUND');
  });

  it('deletes many, and another workspace’s records are not there', async () => {
    const guests = [await lodge.add(GUEST, { name: 'A' }), await lodge.add(GUEST, { name: 'B' })];
    const out = await lodge.run<Outcome>('records.deleteMany', { object: GUEST, ids: [...guests.map((g) => g.id), crypto.randomUUID()] });
    expect([out.changed, out.refused.length]).toEqual([2, 1]);
  });

  /** How many statements the database is asked while a command runs. */
  const statements = async (work: () => Promise<unknown>): Promise<number> => {
    let count = 0;
    const { app } = lodge.p.db;
    const connect = app.connect.bind(app);
    const spy = vi.spyOn(app, 'connect').mockImplementation((async () => {
      const c = await connect();
      const query = c.query.bind(c) as (...a: unknown[]) => unknown;
      const counted = new Proxy(c, {
        get: (target, key) => {
          if (key === 'query')
            return (...a: unknown[]) => {
              count += 1;
              return query(...a);
            };
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === 'function' ? (value.bind(target) as unknown) : value;
        },
      });
      return counted;
    }) as never);
    try {
      await work();
    } finally {
      spy.mockRestore();
    }
    return count;
  };

  it('asks the database as often for many as for a few, to change, move or delete them', async () => {
    const guest = await lodge.add(GUEST, { name: 'Host' });
    const some = async (n: number): Promise<string[]> => {
      const ids: string[] = [];
      for (let i = 0; i < n; i++) ids.push((await lodge.add(BOOKING, { reference: `S-${String(n)}-${String(i)}` })).id);
      return ids;
    };
    const [few, lots] = [await some(3), await some(30)];
    for (const [name, rest] of [
      ['records.changeMany', { change: { set: { guest: guest.id, arrives: '2027-01-05' } } }],
      ['records.changeMany', { change: { moveTo: { field: 'stage', stage: 'confirmed' } } }],
      ['records.deleteMany', {}],
    ] as const) {
      const cost = (ids: string[]): Promise<number> =>
        statements(async () => {
          expect(await lodge.run<Outcome>(name, { object: BOOKING, ids, ...rest })).toEqual({ changed: ids.length, refused: [] });
        });
      const small = await cost(few);
      expect(small).toBeGreaterThan(0);
      expect(await cost(lots)).toBe(small);
    }
  });

  it('writes the same history and events as changing them one by one', async () => {
    const a = await lodge.add(BOOKING, { reference: 'H-1' });
    const b = await lodge.add(BOOKING, { reference: 'H-2' });
    await many(BOOKING, [a.id, b.id], { set: { arrives: '2027-02-01' } });
    await many(BOOKING, [a.id, b.id], { moveTo: { field: 'stage', stage: 'confirmed' } });
    await lodge.run('records.deleteMany', { object: BOOKING, ids: [b.id] });
    const kept = await get(BOOKING, a.id);
    expect([kept.version, kept.values['arrives'], kept.values['stage']]).toEqual([3, '2027-02-01', 'confirmed']);
    const told = await lodge.p.db.withTenant(lodge.ws, (c) =>
      c.query<{ type: string; payload: Record<string, unknown> }>(
        "SELECT type, payload FROM ew.outbox WHERE payload->>'id' = $1 ORDER BY occurred_at, id",
        [b.id],
      ),
    );
    expect(told.rows.map((r) => r.type)).toEqual(['record.created', 'record.updated', 'record.transitioned', 'record.deleted']);
    expect(told.rows[2]?.payload['transition']).toEqual({ field: 'stage', event: 'confirm', from: 'enquiry', to: 'confirmed' });
    const history = await lodge.run<{ action: string }[]>('records.history', { object: BOOKING, id: a.id });
    expect(history.map((h) => h.action)).toEqual(['create', 'update', 'update']);
  });

  it('changes those it can when saving refuses one of them', async () => {
    const one = await lodge.add(ROOM, { name: 'North' });
    const two = await lodge.add(ROOM, { name: 'South' });
    const out = await many(ROOM, [one.id, two.id], { set: { code: 'ONLY' } });
    expect(out).toEqual({ changed: 1, refused: [{ id: two.id, title: 'South', message: 'Another room already has this code' }] });
    expect([(await get(ROOM, one.id)).values['code'], (await get(ROOM, two.id)).values['code']]).toEqual(['ONLY', null]);
  });

  it('lets a rule that counts others of its kind see those that were changed before', async () => {
    await lodge.apply(
      object('custom.bay', 'Bay', 'Bays', 'name'),
      field('custom.bay', 'name', 'text', 'Name'),
      field('custom.bay', 'spot', 'text', 'Spot'),
      define('model:custom.bay_once', 'model', {
        name: 'One per spot',
        object: 'custom.bay',
        purpose: 'validation',
        on: 'save',
        aggregates: { there: { object: 'custom.bay', measure: 'count', where: [{ field: 'spot', op: 'eq', this: 'spot' }] } },
        elements: [
          { id: 'spot', kind: 'input', name: 'spot', type: 'text' },
          { id: 'there', kind: 'input', name: 'there', type: 'number' },
          { id: 'free', kind: 'check', name: 'free', formula: 'ISBLANK(spot) OR there = 0', message: 'The spot is taken' },
        ],
      }),
    );
    const bays = [await lodge.add('custom.bay', { name: 'One' }), await lodge.add('custom.bay', { name: 'Two' })];
    const out = await many(
      'custom.bay',
      bays.map((x) => x.id),
      { set: { spot: 'A' } },
    );
    expect(out.changed).toBe(1);
    expect(out.refused.map((r) => r.message)).toEqual(['The spot is taken']);
  });

  it('orders lists by an index, also in tables made before there was one', async () => {
    const indexes = async (): Promise<string[]> =>
      (
        await lodge.t.owner.query<{ d: string }>(
          "SELECT regexp_replace(indexdef, '^.* USING btree ', '') AS d FROM pg_indexes WHERE schemaname LIKE 't\\_%' AND tablename = 'custom__booking' ORDER BY 1",
        )
      ).rows.map((r) => r.d);
    const made = await indexes();
    expect(made).toContain('(created_at, id) WHERE (deleted_at IS NULL)');
    expect(made).toContain('(arrives, created_at, id) WHERE (deleted_at IS NULL)');
    expect(made).toContain('(arrives DESC NULLS LAST, created_at, id) WHERE (deleted_at IS NULL)');
    expect(made).toContain('(stage) WHERE (stage IS NOT NULL)');
    // A change of the setup finds them there and makes none twice.
    await lodge.apply(field(BOOKING, 'remark', 'text', 'Remark'));
    expect(await indexes()).toEqual(made);
    await lodge.t.owner.query(`DO $$ DECLARE r record; BEGIN
      FOR r IN SELECT schemaname, indexname FROM pg_indexes WHERE schemaname LIKE 't\\_%' AND indexdef LIKE '%created_at, id)%'
      LOOP EXECUTE format('DROP INDEX %I.%I', r.schemaname, r.indexname); END LOOP; END $$`);
    expect((await indexes()).some((d) => d.includes('created_at'))).toBe(false);
    await lodge.t.owner.query(PLATFORM_MIGRATIONS.find((m) => m.id === '0012_list_orders')?.sql ?? '');
    expect(await indexes()).toEqual(made);
  });
});
