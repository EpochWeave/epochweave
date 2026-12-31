/** Old events are deleted once every handler had them; what people can see stays. */
import { uuidv7 } from '@ew/shared/utils';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { field, object, openLodge, type Lodge } from './lodge';

const NOTE = 'custom.note';
let lodge: Lodge;
const count = async (table: 'ew.outbox' | 'ew.inbox' | 'ew.password_resets'): Promise<number> =>
  Number((await lodge.t.owner.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`)).rows[0]?.n);
const relay = async (): Promise<void> => {
  while ((await lodge.p.events.relay()).published > 0);
};

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(object(NOTE, 'Note', 'Notes', 'title'), field(NOTE, 'title', 'text', 'Title'));
}, 120_000);
afterAll(() => lodge.close());

it('keeps new events and those that failed, deletes the rest, and never a record or its history', async () => {
  const note = await lodge.add(NOTE, { title: 'Old' });
  await lodge.add(NOTE, { title: 'Older' });
  await lodge.p.identity.requestPasswordReset(lodge.owner.email);
  await relay();
  const failed = (await lodge.t.owner.query<{ id: string }>('SELECT id FROM ew.outbox ORDER BY id LIMIT 1')).rows[0]?.id ?? uuidv7();
  await lodge.t.owner.query(
    `INSERT INTO ew.event_failures (handler, event_id, attempts, last_error, next_attempt_at, dead) VALUES ('x', $1, 8, 'no', now(), true)`,
    [failed],
  );
  expect(await count('ew.outbox')).toBeGreaterThan(1);
  expect(await lodge.p.housekeeping.sweep(30)).toEqual({ events: 0, handled: 0, deliveries: 0, signIns: 0 });

  lodge.clock.advance(31 * 86_400_000);
  // Written now and not delivered yet, however old everything else is.
  await lodge.add(NOTE, { title: 'New' });
  const swept = await lodge.p.housekeeping.sweep(30);
  expect(swept.events).toBeGreaterThan(0);
  expect(swept.handled).toBeGreaterThan(0);
  expect(swept.signIns).toBe(1);
  const left = (await lodge.t.owner.query<{ id: string; published_at: Date | null }>('SELECT id, published_at FROM ew.outbox')).rows;
  expect(left.filter((e) => e.published_at !== null).map((e) => e.id)).toEqual([failed]);
  expect(left.some((e) => e.published_at === null)).toBe(true);
  await relay();

  expect((await lodge.run<RecordJson>('records.get', { object: NOTE, id: note.id })).values['title']).toBe('Old');
  expect(await lodge.run<unknown[]>('records.history', { object: NOTE, id: note.id })).not.toEqual([]);
});
