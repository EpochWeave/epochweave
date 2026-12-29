import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FixedClock } from '@ew/shared/utils';
import {
  createTestDatabase,
  MemoryRateLimits,
  PLATFORM_MIGRATIONS,
  PostgresRateLimits,
  slidingState,
  type RateLimitStore,
  type TestDatabase,
} from '../../src';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate(PLATFORM_MIGRATIONS);
});
afterAll(async () => {
  await t.drop();
});

const MIN = 60_000;
const stores: [string, (clock: FixedClock) => RateLimitStore][] = [
  ['memory', (c) => new MemoryRateLimits(c)],
  ['postgres', (c) => new PostgresRateLimits(t.db, c)],
];

describe.each(stores)('%s rate-limit store', (_name, make) => {
  it('allows up to the limit in a window, then refuses with when to retry', async () => {
    const clock = new FixedClock(new Date('2026-12-25T10:00:00Z'));
    const s = make(clock);
    const key = `k-${Math.random()}`;
    const states = [];
    for (let i = 0; i < 5; i++) states.push(await s.hit(key, 5, MIN));
    expect(states.map((x) => x.remaining)).toEqual([4, 3, 2, 1, 0]);
    const refused = await s.hit(key, 5, MIN);
    expect(refused).toMatchObject({ allowed: false, remaining: 0, limit: 5 });
    // 5 hits at the window's start: the next fits once the previous window has fully slid away.
    expect(refused.retryAfterSeconds).toBe(72);
    // Other keys are separate.
    expect((await s.hit(`${key}-other`, 5, MIN)).allowed).toBe(true);
  });

  it('slides: the previous window still counts for the part that overlaps', async () => {
    const clock = new FixedClock(new Date('2026-12-25T10:00:00Z'));
    const s = make(clock);
    const key = `k-${Math.random()}`;
    for (let i = 0; i < 10; i++) await s.hit(key, 10, MIN);
    // A quarter into the next window, 75% of last window's 10 still count: 2 more fit, not 10.
    clock.advance(MIN + MIN / 4);
    expect((await s.hit(key, 10, MIN)).allowed).toBe(true);
    expect((await s.hit(key, 10, MIN)).allowed).toBe(true);
    const no = await s.hit(key, 10, MIN);
    expect(no.allowed).toBe(false);
    // Refused hits are not counted: after the window slides, the client gets through.
    for (let i = 0; i < 20; i++) await s.hit(key, 10, MIN);
    clock.advance(MIN);
    expect((await s.hit(key, 10, MIN)).allowed).toBe(true);
    // Two windows later, nothing carries over.
    clock.advance(2 * MIN);
    expect((await s.hit(key, 10, MIN)).remaining).toBe(9);
  });
});

describe('postgres store', () => {
  it('is shared: two instances count the same key together, and concurrent hits never exceed the limit', async () => {
    const clock = new FixedClock(new Date('2026-12-25T10:00:00Z'));
    const a = new PostgresRateLimits(t.db, clock);
    const b = new PostgresRateLimits(t.db, clock);
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? a : b).hit('shared', 25, MIN)));
    expect(results.filter((r) => r.allowed)).toHaveLength(25);
  });

  it('forgets keys idle for a day', async () => {
    const clock = new FixedClock(new Date('2026-12-25T10:00:00Z'));
    const s = new PostgresRateLimits(t.db, clock);
    await s.hit('old-key', 5, MIN);
    expect(await s.prune(new Date('2026-12-27T10:00:00Z'))).toBeGreaterThanOrEqual(1);
  });
});

describe('sliding state', () => {
  it('says when the next hit fits', () => {
    // 4 of 5 used now and 10 last window, a quarter in: estimate 7.5 + 4; the next fits once
    // last window's weight falls to (5 − 5) / 10, i.e. at the window's end.
    expect(slidingState(4, 10, 0, MIN / 4, 5, MIN, false).retryAfterSeconds).toBe(45);
  });
});
