import { createScenario, type Refusal, type Scenario, type ScenarioRecord } from '@ew/sdk/testing';

type Values = Record<string, unknown>;
export const KES = (amount: string) => ({ amount, currency: 'KES' });
/** What an amount field holds, as a number of shillings. */
export const shillings = (r: ScenarioRecord, field: string): number => Number((r.values[field] as { amount: string } | null)?.amount);

/** A hire business in a scenario, with short words for what its people do. The day is 4 January 2027. */
export async function openHire() {
  const s: Scenario = await createScenario({
    install: ['equipment-hire'],
    baseCurrency: 'KES',
    now: '2027-01-04T08:00:00Z',
    people: { asha: 'member', brian: 'member', viewer: 'viewer' },
  });
  const make = (object: string, values: Values, as?: string): Promise<ScenarioRecord> => s.create(`equipmenthire.${object}`, values, as);
  const customer = await make('customer', { name: 'Wanjiru Events', phone: '+254700000001' });
  let items = 0;
  let customers = 0;
  return {
    ...s,
    customer,
    make,
    read: (object: string, r: { id: string }) => s.get(`equipmenthire.${object}`, r.id),
    change: (object: string, r: { id: string }, values: Values) => s.update(`equipmenthire.${object}`, r.id, values),
    move: (r: { id: string }, event: string, as?: string) => s.transition('equipmenthire.booking', r.id, event, as),
    refused: (work: Promise<unknown>): Promise<Refusal> => s.refusal(work),
    item: (owned: number, more: Values = {}): Promise<ScenarioRecord> => {
      items += 1;
      return make('item', {
        name: `Item ${String(items)}`,
        kind: 'tents',
        owned,
        dailyRate: KES('100'),
        replacementPrice: KES('5000'),
        ...more,
      });
    },
    /** Somebody else, whose bookings have nothing in common with the first customer's. */
    rival: (): Promise<ScenarioRecord> => {
      customers += 1;
      return make('customer', { name: `Rival ${String(customers)}`, phone: '+254700000002' });
    },
    /** A quote for some of an item, and its line. */
    quote: async (item: ScenarioRecord, quantity: number, startsOn: string, endsOn: string, more: Values = {}) => {
      const booking = await make('booking', { customer: customer.id, event: 'Wedding', startsOn, endsOn, ...more });
      return { booking, line: await make('line', { booking: booking.id, item: item.id, quantity }) };
    },
    pay: (booking: ScenarioRecord, amount: string, kind = 'payment') =>
      make('payment', { booking: booking.id, kind, paidOn: '2027-01-04', amount: KES(amount), method: 'mpesa' }),
    back: (line: ScenarioRecord, values: Values, as?: string) => make('return', { line: line.id, returnedOn: '2027-01-06', ...values }, as),
  };
}
export type Hire = Awaited<ReturnType<typeof openHire>>;
