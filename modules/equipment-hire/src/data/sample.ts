import { define, type Entry, NS, type Props } from '../shared/build';

/** Everyone and everything here is invented. Days count from the day the sample is loaded. */
const kes = (amount: number): Props => ({ amount: String(amount), currency: 'KES' });
const ref = (id: string): Props => ({ $ref: id });
const day = (n: number): Props => ({ $day: n });

const customer = (id: string, name: string, kind: string, phone: string, town: string): Props => ({
  id,
  object: `${NS}.customer`,
  values: { name, kind, phone, email: `${id}@example.com`, town },
});
const item = (id: string, name: string, kind: string, owned: number, rate: number, replacement: number): Props => ({
  id,
  object: `${NS}.item`,
  values: { name, kind, owned, dailyRate: kes(rate), replacementPrice: kes(replacement), photo: { $file: `samples/${id}.jpg` } },
});
const back = (line: string, on: number, values: Props): Props => ({
  id: `${line}-back-${String(on)}`,
  object: `${NS}.return`,
  values: { line: ref(line), returnedOn: day(on), ...values },
});

interface Hire {
  readonly id: string;
  readonly customer: string;
  readonly event: string;
  readonly place: string;
  readonly from: number;
  readonly to: number;
  readonly items: Readonly<Record<string, number>>;
  readonly more?: Props;
  /** Kind, day, amount and reference. */
  readonly paid?: readonly (readonly [string, number, number, string])[];
  /** Moves before the money comes in, and after. */
  readonly first?: readonly string[];
  readonly then?: readonly string[];
}
/** A booking with its items (named "<booking>-<item>"), its moves and its payments. */
function hire(h: Hire): Props[] {
  return [
    {
      id: h.id,
      object: `${NS}.booking`,
      values: { customer: ref(h.customer), event: h.event, place: h.place, startsOn: day(h.from), endsOn: day(h.to), ...h.more },
    },
    ...Object.entries(h.items).map(([what, quantity]) => ({
      id: `${h.id}-${what}`,
      object: `${NS}.line`,
      values: { booking: ref(h.id), item: ref(what), quantity },
    })),
    ...(h.first ? [{ id: `${h.id}-first`, change: h.id, events: h.first }] : []),
    ...(h.paid ?? []).map(([kind, on, amount, reference], i) => ({
      id: `${h.id}-paid-${String(i)}`,
      object: `${NS}.payment`,
      values: {
        booking: ref(h.id),
        kind,
        paidOn: day(on),
        amount: kes(amount),
        method: reference.startsWith('EFT') ? 'bank' : reference === '' ? 'cash' : 'mpesa',
        reference,
      },
    })),
    ...(h.then ? [{ id: `${h.id}-then`, change: h.id, events: h.then }] : []),
  ];
}

const customers = [
  customer('wanjiru', 'Wanjiru Kamau', 'person', '+254700000101', 'Kiambu'),
  customer('baraka', 'Baraka Chapel', 'group', '+254700000102', 'Nakuru'),
  customer('savanna', 'Savanna Events Ltd', 'company', '+254700000103', 'Nairobi'),
  customer('otieno', 'Otieno & Sons Builders', 'company', '+254700000104', 'Kisumu'),
  customer('halima', 'Halima Yusuf', 'person', '+254700000105', 'Mombasa'),
  customer('mwangaza', 'Mwangaza Academy', 'group', '+254700000106', 'Thika'),
];
const items = [
  item('cheese-tent', 'Cheese tent, 100 seats', 'tents', 6, 6500, 85000),
  item('a-frame-tent', 'A-frame tent, 50 seats', 'tents', 8, 3500, 45000),
  item('plastic-chair', 'Plastic chair, white', 'seating', 600, 15, 1200),
  item('gold-chair', 'Chiavari chair, gold', 'seating', 150, 150, 6500),
  item('round-table', 'Round table with cloth, 10 seats', 'seating', 40, 250, 7500),
  item('speaker', 'Speaker, 15 inch', 'sound', 8, 1800, 48000),
  item('microphone', 'Wireless microphone', 'sound', 10, 800, 18000),
  item('generator', 'Generator, 10 kVA', 'tools', 3, 7000, 320000),
  item('mixer', 'Concrete mixer', 'tools', 2, 4500, 180000),
  item('drill', 'Rotary hammer drill', 'tools', 5, 1200, 38000),
];

const finished = [
  ...hire({
    id: 'harvest',
    customer: 'baraka',
    event: 'Harvest thanksgiving',
    place: 'Nakuru Showground',
    from: -40,
    to: -39,
    items: { 'cheese-tent': 2, 'plastic-chair': 300, speaker: 4, microphone: 4 },
    more: { delivery: kes(6000), deposit: kes(20000), discount: kes(3000) },
    first: ['confirm'],
    paid: [
      ['deposit', -45, 20000, 'SKA4K7P2QX'],
      ['payment', -39, 38800, 'SKF8M1R6TW'],
    ],
    then: ['handOut'],
  }),
  back('harvest-cheese-tent', -39, { good: 2 }),
  back('harvest-plastic-chair', -39, { good: 300 }),
  back('harvest-speaker', -39, { good: 4 }),
  back('harvest-microphone', -39, { good: 4 }),
  { id: 'harvest-settled', change: 'harvest', events: ['takeBack', 'settle'] },
  ...hire({
    id: 'prizes',
    customer: 'mwangaza',
    event: 'Prize-giving day',
    place: 'Mwangaza Academy, Thika',
    from: -19,
    to: -19,
    items: { 'a-frame-tent': 3, 'plastic-chair': 250, speaker: 2 },
    more: { delivery: kes(4000), deposit: kes(8000) },
    first: ['confirm'],
    paid: [
      ['deposit', -26, 8000, 'SKR2B9N5YD'],
      ['payment', -18, 16050, 'EFT 40118'],
    ],
    then: ['handOut'],
  }),
  back('prizes-a-frame-tent', -19, { good: 3 }),
  back('prizes-plastic-chair', -19, { good: 247, damaged: 2, missing: 1, damageCharge: kes(1000), note: 'Two cracked seats' }),
  back('prizes-speaker', -19, { good: 2 }),
  { id: 'prizes-settled', change: 'prizes', events: ['takeBack', 'settle'] },
];

const running = [
  // Late: half is back, the generator is not.
  ...hire({
    id: 'slab',
    customer: 'otieno',
    event: 'Slab casting',
    place: 'Milimani, Kisumu',
    from: -5,
    to: -2,
    items: { mixer: 1, generator: 1, drill: 2 },
    more: { delivery: kes(5000), deposit: kes(20000) },
    first: ['confirm'],
    paid: [['deposit', -6, 20000, 'EFT 40251']],
    then: ['handOut'],
  }),
  back('slab-drill', -2, { good: 2 }),
  back('slab-mixer', -1, { good: 1 }),
  // Due back today.
  ...hire({
    id: 'ruracio',
    customer: 'wanjiru',
    event: 'Ruracio',
    place: 'Limuru',
    from: -1,
    to: 0,
    items: { 'a-frame-tent': 2, 'plastic-chair': 100, 'round-table': 10, speaker: 2, microphone: 2 },
    more: { delivery: kes(3500), deposit: kes(10000) },
    first: ['confirm'],
    paid: [
      ['deposit', -10, 10000, 'SLA6T3V9MK'],
      ['payment', -1, 8000, 'SLB1W5X8RP'],
    ],
    then: ['handOut'],
  }),
  ...hire({
    id: 'launch',
    customer: 'savanna',
    event: 'Product launch',
    place: 'Westlands, Nairobi',
    from: 0,
    to: 2,
    items: { 'gold-chair': 120, 'round-table': 12, speaker: 2, microphone: 4, generator: 1 },
    more: { delivery: kes(8000), deposit: kes(40000) },
    first: ['confirm'],
    paid: [['deposit', -4, 40000, 'EFT 40307']],
    then: ['handOut'],
  }),
  // Back with something missing, and not paid.
  ...hire({
    id: 'nikah',
    customer: 'halima',
    event: 'Nikah',
    place: 'Nyali, Mombasa',
    from: -8,
    to: -7,
    items: { 'cheese-tent': 1, 'gold-chair': 80 },
    more: { deposit: kes(15000) },
    first: ['confirm'],
    paid: [['deposit', -12, 15000, 'SLC9Z2Q4HN']],
    then: ['handOut'],
  }),
  back('nikah-cheese-tent', -7, { good: 1 }),
  back('nikah-gold-chair', -7, { good: 77, damaged: 1, missing: 2, damageCharge: kes(1800), note: 'One leg cracked, two never found' }),
  { id: 'nikah-back', change: 'nikah', events: ['takeBack'] },
];

const coming = [
  ...hire({
    id: 'crusade',
    customer: 'baraka',
    event: 'Open-air crusade',
    place: 'Afraha Grounds, Nakuru',
    from: 5,
    to: 7,
    items: { 'cheese-tent': 5, 'plastic-chair': 450, speaker: 4, microphone: 4 },
    more: { delivery: kes(9000), deposit: kes(60000) },
    first: ['confirm'],
    paid: [['deposit', -1, 60000, 'SLD3E7G1JV']],
  }),
  ...hire({
    id: 'reunion',
    customer: 'wanjiru',
    event: 'Family reunion',
    place: 'Tigoni',
    from: 2,
    to: 2,
    items: { 'a-frame-tent': 1, 'plastic-chair': 60 },
    more: { deposit: kes(2000) },
    first: ['confirm'],
  }),
  // Wants two cheese tents while five of the six are at the crusade: it cannot be confirmed.
  ...hire({
    id: 'wedding',
    customer: 'savanna',
    event: 'Garden wedding',
    place: 'Karen, Nairobi',
    from: 6,
    to: 6,
    items: { 'cheese-tent': 2, 'gold-chair': 140, 'round-table': 14 },
    more: { delivery: kes(7000), deposit: kes(25000) },
  }),
  ...hire({
    id: 'sports',
    customer: 'mwangaza',
    event: 'Sports day',
    place: 'Thika Stadium',
    from: 20,
    to: 20,
    items: { 'a-frame-tent': 4, 'plastic-chair': 300 },
    more: { delivery: kes(4000) },
  }),
];

/** A week in the yard of a hire business: something finished, late, due today, going out and asked for. */
export const sample: Entry = define(`sample:${NS}.demo`, 'sample', {
  name: 'A week at the hire yard',
  description: 'Equipment with pictures, six customers, and bookings that are quoted, confirmed, out, late, returned and settled.',
  elements: [...customers, ...items, ...finished, ...running, ...coming],
});
