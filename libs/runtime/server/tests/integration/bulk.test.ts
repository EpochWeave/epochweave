/** The same change to many records: each by its own rights and rules, and none held back by another. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { BOOKING, GUEST, openLodge, ROOM, type Lodge } from './lodge';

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
});
