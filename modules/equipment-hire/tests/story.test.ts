/** One booking from the quote to the last shilling, the way the business would do it. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { KES, openHire, shillings, type Hire } from './hire';

let h: Hire;
beforeAll(async () => {
  h = await openHire();
}, 180_000);
afterAll(async () => {
  await h.close();
});

it('book, pay a deposit, hand out, take back with one damaged, charge and settle', async () => {
  const chairs = await h.item(200, { name: 'Chair', kind: 'seating', dailyRate: KES('30'), replacementPrice: KES('2500') });
  const { booking, line } = await h.quote(chairs, 100, '2027-01-05', '2027-01-06', { delivery: KES('2000'), deposit: KES('3000') });
  expect(shillings(await h.read('booking', booking), 'total')).toBe(8000);
  expect((await h.refused(h.pay(booking, '3000', 'deposit'))).message).toContain('Confirm the booking before taking money');

  await h.move(booking, 'confirm');
  expect((await h.refused(h.move(booking, 'handOut'))).message).toContain('Take the deposit first');
  const deposit = await h.pay(booking, '3000', 'deposit');
  expect(deposit.values['number']).toBe('RCT-2027-0001');
  await h.move(booking, 'handOut');

  await h.back(line, { good: 99, damaged: 1, damageCharge: KES('800') });
  expect((await h.read('item', chairs)).values).toMatchObject({ inRepair: '1', fit: '199' });
  await h.move(booking, 'takeBack');
  expect(shillings(await h.read('booking', booking), 'balance')).toBe(5800);
  expect(shillings(await h.read('customer', h.customer), 'owes')).toBe(5800);
  expect((await h.refused(h.move(booking, 'settle'))).message).toContain('Collect what the customer still owes');

  await h.pay(booking, '5800');
  await h.move(booking, 'settle');
  expect((await h.read('booking', booking)).values).toMatchObject({ status: 'settled' });
  expect(shillings(await h.read('customer', h.customer), 'owes')).toBe(0);
  expect((await h.refused(h.pay(booking, '10'))).message).toContain('This booking is settled');
});

it('takes everything back at once when nothing happened to it', async () => {
  const tent = await h.item(3);
  const { booking, line } = await h.quote(tent, 2, '2027-01-03', '2027-01-04');
  await h.make('line', { booking: booking.id, item: (await h.item(5)).id, quantity: 4 });
  await h.move(booking, 'confirm');
  await h.move(booking, 'handOut');
  await h.back(line, { good: 1, returnedOn: '2027-01-04' });
  expect((await h.workflow('workflow:equipmenthire.allBackInGoodOrder', booking.id)).status).toBe('completed');
  expect((await h.read('booking', booking)).values).toMatchObject({ status: 'returned', held: '0' });
  expect((await h.list('equipmenthire.return', [{ field: 'line', op: 'eq', value: line.id }])).map((r) => r.values['good'])).toHaveLength(
    2,
  );
});

it('lets a viewer look but not book', async () => {
  expect((await h.list('equipmenthire.booking', [], 'viewer')).length).toBeGreaterThan(0);
  const work = h.make('customer', { name: 'X', phone: '+254700000009' }, 'viewer');
  expect((await h.refused(work)).code).toBe('FORBIDDEN');
});
