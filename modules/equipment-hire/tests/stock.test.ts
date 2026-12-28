/** Nothing is promised twice: overlapping bookings, people at the same moment, and what is damaged or late. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openHire, type Hire } from './hire';

let h: Hire;
beforeAll(async () => {
  h = await openHire();
}, 180_000);
afterAll(async () => {
  await h.close();
});
const free = async (item: { id: string }, from: string, to: string, without?: string): Promise<number | undefined> =>
  (await h.run<{ free: number }[]>('capacity.free', { object: 'equipmenthire.line', resources: [item.id], from, to, without }))[0]?.free;

describe('bookings that overlap', () => {
  it('share what there is, and the refusal says what is free and when', async () => {
    const tent = await h.item(5, { name: 'Pagoda tent' });
    const first = await h.quote(tent, 3, '2027-02-01', '2027-02-03');
    await h.move(first.booking, 'confirm');
    const second = await h.quote(tent, 3, '2027-02-03', '2027-02-04');
    expect(await free(tent, '2027-02-03', '2027-02-04', second.booking.id)).toBe(2);
    expect(await h.refused(h.move(second.booking, 'confirm'))).toMatchObject({
      code: 'CONFLICT',
      message: 'Pagoda tent: 3 wanted, 2 of 5 free from 3 Feb 2027 to 4 Feb 2027',
    });
    expect((await h.read('booking', second.booking)).values['status']).toBe('quote');
    await h.change('line', second.line, { quantity: 2 });
    await h.move(second.booking, 'confirm');
  });

  it('do not add up when they never meet', async () => {
    const tent = await h.item(5);
    for (const [from, to] of [
      ['2027-03-01', '2027-03-02'],
      ['2027-03-04', '2027-03-05'],
    ] as const)
      await h.move((await h.quote(tent, 4, from, to)).booking, 'confirm');
    await h.move((await h.quote(tent, 1, '2027-03-01', '2027-03-05')).booking, 'confirm');
    expect(await free(tent, '2027-03-03', '2027-03-03')).toBe(4);
    expect(await free(tent, '2027-03-01', '2027-03-05')).toBe(0);
  });

  it('count the same item twice on one booking', async () => {
    const tent = await h.item(5);
    const { booking } = await h.quote(tent, 3, '2027-04-01', '2027-04-01');
    await h.make('line', { booking: booking.id, item: tent.id, quantity: 3 });
    expect((await h.refused(h.move(booking, 'confirm'))).message).toContain('6 wanted, 5 of 5 free on 1 Apr 2027');
  });

  it('give back what a cancelled or reopened booking had', async () => {
    const tent = await h.item(1);
    const { booking } = await h.quote(tent, 1, '2027-04-05', '2027-04-06');
    await h.move(booking, 'confirm');
    expect((await h.refused(h.change('booking', booking, { endsOn: '2027-04-09' }))).code).toBe('CONFLICT');
    await h.move(booking, 'change');
    await h.change('booking', booking, { endsOn: '2027-04-09' });
    await h.move(booking, 'confirm');
    expect(await free(tent, '2027-04-09', '2027-04-09')).toBe(0);
    await h.move(booking, 'cancel');
    expect(await free(tent, '2027-04-05', '2027-04-09')).toBe(1);
  });
});

// Different customers: bookings of one customer already wait for each other at the customer's balance.
describe('at the same moment', () => {
  it('twenty bookings for the last seven tents: seven are confirmed', async () => {
    const tent = await h.item(7);
    const quotes = await Promise.all(
      Array.from({ length: 20 }, async () => h.quote(tent, 1, '2027-05-01', '2027-05-02', { customer: (await h.rival()).id })),
    );
    const results = await Promise.allSettled(quotes.map(({ booking }, i) => h.move(booking, 'confirm', i % 2 === 0 ? 'asha' : 'brian')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(7);
    for (const r of results) if (r.status === 'rejected') expect(String(r.reason)).toContain('none of 7 free');
    expect(await free(tent, '2027-05-01', '2027-05-02')).toBe(0);
  }, 60_000);

  it('two bookings that need the same two items in another order', async () => {
    const [a, b] = [await h.item(1), await h.item(1)];
    const one = await h.quote(a, 1, '2027-05-05', '2027-05-05');
    await h.make('line', { booking: one.booking.id, item: b.id, quantity: 1 });
    const two = await h.quote(b, 1, '2027-05-05', '2027-05-05', { customer: (await h.rival()).id });
    await h.make('line', { booking: two.booking.id, item: a.id, quantity: 1 });
    const results = await Promise.allSettled([h.move(one.booking, 'confirm'), h.move(two.booking, 'confirm')]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('two people take back the same chairs: they are counted once', async () => {
    const chairs = await h.item(10);
    const { booking, line } = await h.quote(chairs, 10, '2027-01-04', '2027-01-06');
    await h.move(booking, 'confirm');
    await h.move(booking, 'handOut');
    const results = await Promise.allSettled([h.back(line, { good: 10 }, 'asha'), h.back(line, { good: 10 }, 'brian')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await h.read('line', line)).values).toMatchObject({ returned: '10', held: '0' });
  });
});

describe('what is not on the shelf', () => {
  it('damaged pieces come back when repaired, missing ones do not', async () => {
    const speakers = await h.item(10);
    const { booking, line } = await h.quote(speakers, 6, '2027-01-04', '2027-01-06');
    await h.move(booking, 'confirm');
    await h.move(booking, 'handOut');
    const back = await h.back(line, { good: 3, damaged: 2, missing: 1 });
    expect((await h.read('item', speakers)).values).toMatchObject({ inRepair: '2', lost: '1', fit: '7' });
    await h.move(booking, 'takeBack');
    await h.change('return', back, { repaired: 2 });
    expect((await h.read('item', speakers)).values).toMatchObject({ inRepair: '0', lost: '1', fit: '9' });
    expect((await h.refused(h.change('return', back, { repaired: 3 }))).message).toContain('No more can be repaired');
  });

  it('what is late stays taken until it is back', async () => {
    const drill = await h.item(1);
    const { booking, line } = await h.quote(drill, 1, '2027-01-02', '2027-01-03');
    await h.move(booking, 'confirm');
    await h.move(booking, 'handOut');
    const next = await h.quote(drill, 1, '2027-01-04', '2027-01-05');
    expect((await h.refused(h.move(next.booking, 'confirm'))).message).toContain('none of 1 free');
    await h.back(line, { good: 1, returnedOn: '2027-01-04' });
    await h.move(next.booking, 'confirm');
  });

  it('damage is recorded also when later bookings then have too few', async () => {
    const tent = await h.item(2);
    const now = await h.quote(tent, 1, '2027-01-04', '2027-01-05');
    const later = await h.quote(tent, 2, '2027-01-20', '2027-01-21');
    for (const { booking } of [now, later]) await h.move(booking, 'confirm');
    await h.move(now.booking, 'handOut');
    await h.back(now.line, { damaged: 1, returnedOn: '2027-01-05' });
    expect(await free(tent, '2027-01-20', '2027-01-21')).toBe(-1);
  });
});
