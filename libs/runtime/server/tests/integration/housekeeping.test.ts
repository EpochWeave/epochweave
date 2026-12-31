/** Only sign-in steps that nobody can use any more are deleted; events stay, however old. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { field, object, openLodge, type Lodge } from './lodge';

const NOTE = 'custom.note';
let lodge: Lodge;
const count = async (table: 'ew.outbox' | 'ew.inbox' | 'ew.password_resets'): Promise<number> =>
  Number((await lodge.t.owner.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`)).rows[0]?.n);

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(object(NOTE, 'Note', 'Notes', 'title'), field(NOTE, 'title', 'text', 'Title'));
}, 120_000);
afterAll(() => lodge.close());

it('deletes a link to reset a password long after it ran out, and no event', async () => {
  await lodge.add(NOTE, { title: 'Old' });
  await lodge.p.identity.requestPasswordReset(lodge.owner.email);
  while ((await lodge.p.events.relay()).published > 0);
  const [events, handled] = [await count('ew.outbox'), await count('ew.inbox')];
  expect(events).toBeGreaterThan(0);
  expect(handled).toBeGreaterThan(0);
  expect(await lodge.p.housekeeping.sweep()).toBe(0);

  lodge.clock.advance(400 * 86_400_000);
  expect(await lodge.p.housekeeping.sweep()).toBe(1);
  expect(await count('ew.password_resets')).toBe(0);
  expect([await count('ew.outbox'), await count('ew.inbox')]).toEqual([events, handled]);
});
