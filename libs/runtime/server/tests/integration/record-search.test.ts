/** Search over every object of a workspace: by name first, and never more than the person may read. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOOKING, GUEST, openLodge, ROOM, type Lodge, type Person } from './lodge';

interface Hits {
  readonly hits: readonly { object: string; title: string; found?: { label: string; text: string } }[];
}
let lodge: Lodge;
const titles = async (query: string, who?: Person): Promise<string[]> =>
  (await lodge.run<Hits>('records.search', { query }, who)).hits.map((h) => h.title);

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.add(GUEST, {
    name: 'Omar Acacia',
    phone: '0712 000 106',
    notes: 'Prefers a quiet room, far from the generator and the road',
  });
  await lodge.add(ROOM, { name: 'Acacia tent', code: 'ACA', kind: 'tent' });
  await lodge.add(BOOKING, { reference: 'ML-101' });
  for (let n = 1; n <= 7; n += 1) await lodge.add(GUEST, { name: `Wambui ${String(n)}`, notes: 'Came with 100% of the family_name' });
}, 120_000);
afterAll(() => lodge.close());

describe('searching all records', () => {
  it('finds each kind of record, those named so first', async () => {
    expect(await titles('acacia')).toEqual(['Acacia tent', 'Omar Acacia']);
    expect(await titles('ml-1')).toEqual(['ML-101']);
    expect(await titles('nothing like it')).toEqual([]);
  });

  it('says where the words are when the name does not have them', async () => {
    const { hits } = await lodge.run<Hits>('records.search', { query: 'quiet room' });
    expect(hits).toEqual([
      expect.objectContaining({ title: 'Omar Acacia', found: { label: 'Notes', text: expect.stringContaining('quiet room') as string } }),
    ]);
  });

  it('finds a phone number however it was spaced', async () => {
    expect(await titles('0712000106')).toEqual(['Omar Acacia']);
    expect(await titles('0712 000 106')).toEqual(['Omar Acacia']);
  });

  it('takes signs as they are, and stops at a few of each object', async () => {
    expect(await titles('100%')).toHaveLength(5);
    expect(await titles('family_name')).toHaveLength(5);
    expect(await titles('1000')).toEqual([]);
    expect(await titles("'; DROP TABLE x; --")).toEqual([]);
  });

  it('shows only what the person may read', async () => {
    const desk = await lodge.staff('Desk', { objects: { [GUEST]: { read: 'own', create: true }, [ROOM]: { read: 'all' } } });
    expect(await titles('acacia', desk)).toEqual(['Acacia tent']);
    await lodge.add(GUEST, { name: 'Acacia Njeri' }, desk);
    await lodge.p.access.settle();
    expect(await titles('acacia', desk)).toEqual(['Acacia Njeri', 'Acacia tent']);
    expect(await titles('ml-1', desk)).toEqual([]);
  });

  it('leaves out what was deleted', async () => {
    const gone = await lodge.add(GUEST, { name: 'Zawadi' });
    await lodge.run('records.delete', { object: GUEST, id: gone.id, version: gone.version });
    expect(await titles('zawadi')).toEqual([]);
  });
});
