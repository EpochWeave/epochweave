/** What a booking costs, what comes back in parts, and every way money moves. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KES, openHire, shillings, type Hire } from './hire';

let h: Hire;
beforeAll(async () => {
  h = await openHire();
}, 180_000);
afterAll(async () => {
  await h.close();
});
const out = async (quantity: number, more: Record<string, unknown> = {}) => {
  const made = await h.quote(await h.item(50), quantity, '2027-01-04', '2027-01-05', more);
  await h.move(made.booking, 'confirm');
  await h.move(made.booking, 'handOut');
  return made;
};
const balance = async (booking: { id: string }): Promise<number> => shillings(await h.read('booking', booking), 'balance');

describe('returns in parts', () => {
  it('are added up over days, and never over what went out', async () => {
    const { booking, line } = await out(10);
    await h.back(line, { good: 4, returnedOn: '2027-01-05' });
    expect((await h.read('line', line)).values).toMatchObject({ returned: '4', held: '6' });
    expect((await h.refused(h.back(line, { good: 7 }))).message).toContain('That is more than is still out');
    expect((await h.refused(h.move(booking, 'takeBack'))).message).toContain('Account for everything that is out');
    const last = await h.back(line, { good: 6, returnedOn: '2027-01-05' });
    expect((await h.refused(h.change('return', last, { good: 7 }))).message).toContain('That is more than is still out');
    expect(await balance(booking)).toBe(2000);
    await h.move(booking, 'takeBack');
  });

  it('cost a day of hire per piece for each day late', async () => {
    const { booking, line } = await out(10);
    await h.back(line, { good: 4, returnedOn: '2027-01-05' });
    const late = await h.back(line, { good: 5, damaged: 1, returnedOn: '2027-01-08' });
    expect(late.values).toMatchObject({ daysLate: '3' });
    expect(shillings(late, 'charge')).toBe(6 * 3 * 100);
    expect(await balance(booking)).toBe(2000 + 1800);
  });

  it('cost the replacement price for what is missing, and what was agreed for damage', async () => {
    const { booking, line } = await out(10);
    const back = await h.back(line, { good: 7, damaged: 2, missing: 1, damageCharge: KES('750.50'), returnedOn: '2027-01-05' });
    expect(shillings(back, 'charge')).toBe(5750.5);
    expect(await balance(booking)).toBe(7750.5);
    await h.run('records.delete', { object: 'equipmenthire.return', id: back.id, version: back.version });
    expect(await balance(booking)).toBe(2000);
  });

  it.each([
    [{}, 'Say how many came back or are missing'],
    [{ good: -1, damaged: 3 }, 'Say how many came back or are missing'],
    [{ good: 1, returnedOn: '2027-01-03' }, 'before the booking starts'],
    [{ good: 1, damageCharge: KES('10') }, 'Say how many are damaged'],
  ])('refuse %j', async (values, message) => {
    const { line } = await out(5);
    expect((await h.refused(h.back(line, values))).message).toContain(message);
  });

  it('need a booking that was handed out', async () => {
    const { line } = await h.quote(await h.item(5), 1, '2027-01-04', '2027-01-05');
    expect((await h.refused(h.back(line, { good: 1 }))).message).toContain('was not handed out');
  });
});

describe('the balance', () => {
  it('follows discounts, deposits, payments, removed payments and refunds', async () => {
    const { booking, line } = await out(10, { discount: KES('500'), delivery: KES('1500') });
    expect(await balance(booking)).toBe(3000);
    await h.pay(booking, '1000', 'deposit');
    const wrong = await h.pay(booking, '700');
    expect(await balance(booking)).toBe(1300);
    await h.run('records.delete', { object: 'equipmenthire.payment', id: wrong.id, version: wrong.version });
    await h.pay(booking, '2600');
    expect(await balance(booking)).toBe(-600);
    await h.back(line, { good: 10, returnedOn: '2027-01-05' });
    await h.move(booking, 'takeBack');
    expect((await h.refused(h.move(booking, 'settle'))).message).toContain('Give back what the customer paid too much');
    expect((await h.refused(h.pay(booking, '3601', 'refund'))).message).toContain('More would be refunded than the customer has paid');
    await h.pay(booking, '600', 'refund');
    await h.move(booking, 'settle');
  });

  it('counts payments that arrive together', async () => {
    const { booking } = await out(10);
    await Promise.all(Array.from({ length: 8 }, () => h.pay(booking, '100')));
    expect(await balance(booking)).toBe(1200);
  });

  it('of a cancelled booking is what the customer gets back', async () => {
    const { booking } = await h.quote(await h.item(5), 1, '2027-06-01', '2027-06-01', { deposit: KES('50') });
    await h.move(booking, 'confirm');
    await h.pay(booking, '50', 'deposit');
    await h.move(booking, 'cancel');
    expect(await balance(booking)).toBe(-50);
    await h.pay(booking, '50', 'refund');
    expect(await balance(booking)).toBe(0);
  });

  it('keeps a settled booking as it was', async () => {
    const { booking, line } = await out(1);
    const back = await h.back(line, { damaged: 1, returnedOn: '2027-01-05' });
    await h.pay(booking, '200');
    await h.move(booking, 'takeBack');
    await h.move(booking, 'settle');
    expect((await h.refused(h.change('return', back, { damageCharge: KES('10') }))).message).toContain('This booking is settled');
    await h.change('return', back, { repaired: 1 });
  });
});

describe('the price of a booked item', () => {
  it('is taken from the item, can be agreed otherwise, and stays when the price list changes', async () => {
    const tent = await h.item(9);
    const { booking, line } = await h.quote(tent, 2, '2027-07-01', '2027-07-01');
    const agreed = await h.make('line', { booking: booking.id, item: tent.id, quantity: 1, dailyRate: KES('80') });
    expect([shillings(line, 'dailyRate'), shillings(agreed, 'dailyRate')]).toEqual([100, 80]);
    await h.change('item', tent, { dailyRate: KES('999') });
    expect(shillings(await h.change('line', line, { quantity: 3 }), 'perDay')).toBe(300);
  });

  it('follows when another item is picked', async () => {
    const { line } = await h.quote(await h.item(9), 2, '2027-07-01', '2027-07-01');
    const other = await h.item(9, { dailyRate: KES('250') });
    const moved = await h.change('line', line, { item: other.id });
    expect(shillings(moved, 'dailyRate')).toBe(250);
    expect(moved.values['name']).toBe(other.values['name']);
  });
});

it('a booking ends after it starts and costs no less than nothing', async () => {
  const item = await h.item(9);
  expect((await h.refused(h.quote(item, 1, '2027-07-02', '2027-07-01'))).message).toContain('The last day is before the first');
  const { booking } = await h.quote(item, 1, '2027-07-01', '2027-07-01', { discount: KES('101') });
  expect((await h.refused(h.move(booking, 'confirm'))).message).toContain('Keep the discount within the price');
  const empty = await h.make('booking', { customer: h.customer.id, event: 'Empty', startsOn: '2027-07-01', endsOn: '2027-07-01' });
  expect((await h.refused(h.move(empty, 'confirm'))).message).toContain('Add what the customer hires');
});
