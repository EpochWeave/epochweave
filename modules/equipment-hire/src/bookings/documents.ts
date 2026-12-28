import { define, type Entry, NS } from '../shared/build';

const CUSTOMER = { field: 'customer', label: 'For', fields: ['phone', 'email', 'town'] };
const EVENT = [
  { field: 'event' },
  { field: 'place' },
  { field: 'startsOn', label: 'From' },
  { field: 'endsOn', label: 'To' },
  { field: 'days' },
];
const items = (...columns: { field: string; label?: string }[]) => ({
  object: `${NS}.line`,
  via: 'booking',
  columns: [{ field: 'item' }, { field: 'quantity' }, ...columns],
});

/** What a booking prints: the quote, the sheet signed at the hand-over, and the final account. */
export const documents: Entry[] = [
  define(`document:${NS}.quote`, 'document', {
    name: 'Quote',
    object: `${NS}.booking`,
    stages: ['quote', 'confirmed'],
    party: CUSTOMER,
    fields: EVENT,
    lines: items({ field: 'dailyRate', label: 'Price' }, { field: 'perDay' }),
    totals: [
      { field: 'perDay' },
      { field: 'hire', label: 'Hire for all days' },
      { field: 'delivery' },
      { field: 'discount' },
      { field: 'total' },
    ],
    notes: [
      {
        label: 'Booking',
        text: 'Equipment is kept for you once the booking is confirmed. The deposit is paid before anything is handed out.',
      },
      {
        label: 'Return',
        text: 'Each day late is charged as a day of hire. Damage is charged at the cost of repair, and missing pieces at their replacement price.',
      },
    ],
    signatures: ['Accepted by'],
  }),
  define(`document:${NS}.handOver`, 'document', {
    name: 'Hand-over sheet',
    object: `${NS}.booking`,
    stages: ['confirmed', 'out'],
    party: CUSTOMER,
    fields: EVENT,
    lines: items(),
    notes: [{ text: 'Received complete and in good order, to be returned by the last day.' }],
    signatures: ['Handed out by', 'Received by'],
  }),
  define(`document:${NS}.account`, 'document', {
    name: 'Account',
    object: `${NS}.booking`,
    stages: ['out', 'returned', 'settled'],
    party: CUSTOMER,
    fields: EVENT,
    lines: items({ field: 'perDay' }, { field: 'charges' }),
    totals: [
      { field: 'hire', label: 'Hire for all days' },
      { field: 'delivery' },
      { field: 'discount' },
      { field: 'charges' },
      { field: 'total' },
      { field: 'paid' },
      { field: 'balance' },
    ],
  }),
];
