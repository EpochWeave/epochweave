/** What a client sees in a demo: the sample week, the first screen of the day, and the papers. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ScenarioRecord } from '@ew/sdk/testing';
import { openHire, shillings, type Hire } from './hire';

let h: Hire;
let bookings: Map<string, ScenarioRecord>;
beforeAll(async () => {
  h = await openHire();
  await h.loadSample();
  bookings = new Map((await h.list('equipmenthire.booking')).map((b) => [String(b.values['event']), b]));
}, 180_000);
afterAll(async () => {
  await h.close();
});
const booking = (event: string): ScenarioRecord => {
  const found = bookings.get(event);
  if (!found) throw new Error(`no booking "${event}"`);
  return found;
};

describe('the sample week', () => {
  it('has a booking at every stage', () => {
    const stages = [...bookings.values()].map((b) => b.values['status']);
    expect(new Set(stages)).toEqual(new Set(['quote', 'confirmed', 'out', 'returned', 'settled']));
  });

  it('has a wedding that cannot be confirmed, because its tents are at the crusade', async () => {
    expect((await h.refused(h.move(booking('Garden wedding'), 'confirm'))).message).toBe(
      'Cheese tent, 100 seats: 2 wanted, 1 of 6 free on 10 Jan 2027',
    );
  });

  it('has pictures of all equipment', async () => {
    for (const item of await h.list('equipmenthire.item')) expect(item.values['photo'], String(item.values['name'])).toHaveLength(1);
  });

  it('can be removed again', async () => {
    const other = await openHire();
    await other.loadSample();
    await other.run('sampleData.remove', { used: 'keep' });
    await other.platform.sampleData.runNext();
    expect(await other.list('equipmenthire.booking')).toEqual([]);
    expect(await other.list('equipmenthire.customer')).toHaveLength(1);
    await other.close();
  }, 60_000);
});

interface Report {
  readonly datasets: Readonly<
    Record<
      string,
      { readonly rows?: readonly { readonly values: Readonly<Record<string, string | null>> }[]; readonly records?: readonly unknown[] }
    >
  >;
}

it('the first screen says what is out, due today, late and owed', async () => {
  const { datasets } = await h.run<Report>('reports.run', { report: 'report:equipmenthire.today', to: '2027-01-04' });
  const figure = (id: string): number => Number(datasets[id]?.rows?.[0]?.values[id]);
  expect([figure('out'), figure('due'), figure('late')]).toEqual([3, 1, 1]);
  const owed = [...bookings.values()].filter((b) => ['confirmed', 'out', 'returned'].includes(String(b.values['status'])));
  expect(figure('owed')).toBe(owed.reduce((sum, b) => sum + shillings(b, 'balance'), 0));
  expect(datasets['comingBack']?.records).toHaveLength(2);
  expect(datasets['goingOut']?.records).toHaveLength(2);
});

describe('the papers', () => {
  it.each([
    ['Garden wedding', 'quote', 'Quote'],
    ['Open-air crusade', 'handOver', 'Hand-over sheet'],
    ['Nikah', 'account', 'Account'],
  ])('of %s: the %s is a PDF named after it', async (event, document, name) => {
    const { number } = booking(event).values;
    const made = await h.run<{ name: string; type: string }>('documents.render', {
      document: `document:equipmenthire.${document}`,
      id: booking(event).id,
    });
    expect(made).toMatchObject({ name: `${name} ${String(number)}.pdf`, type: 'application/pdf' });
  });

  it('a receipt says who paid what, how and for which booking', async () => {
    const [deposit] = await h.list('equipmenthire.payment', [{ field: 'booking', op: 'eq', value: booking('Open-air crusade').id }]);
    const receipt = await h.run<{ party?: { name: string }; details: { label: string; value: string }[]; totals: { value: string }[] }>(
      'documents.page',
      {
        id: deposit?.id,
        layout: (await h.run<{ components: { id: string; props: unknown }[] }>('metadata.resolved')).components.find(
          (c) => c.id === 'document:equipmenthire.receipt',
        )?.props,
      },
    );
    expect(receipt.party?.name).toBe('Baraka Chapel');
    expect(receipt.totals.map((t) => t.value).join()).toContain('60,000');
    expect(receipt.details.map((d) => d.value)).toEqual(
      expect.arrayContaining(['Deposit', 'M-Pesa', 'SLD3E7G1JV', 'Open-air crusade', String(booking('Open-air crusade').values['number'])]),
    );
  });
});
