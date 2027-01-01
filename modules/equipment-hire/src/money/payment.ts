import { check, define, type Entry, field, history, input, KES, NS, object, options, shown, value } from '../shared/build';

/** Money taken from a customer for a booking, or given back. */
export const payment: Entry[] = [
  object('payment', 'Payment', 'Payments', {
    sidebar: { position: 4 },
    titleField: 'number',
    icon: 'wallet',
    listed: true,
    layout: `layout:${NS}.payment`,
  }),
  field('payment', 'number', 'text', 'Number', { sequence: { pattern: 'RCT-{YYYY}-{####}', on: 'create', date: 'paidOn' } }),
  // Booked items are fixed once a booking is confirmed; payments go on.
  field('payment', 'booking', 'relation', 'Booking', { target: `${NS}.booking`, parent: true, lockWithParent: false, required: true }),
  field('payment', 'kind', 'select', 'Kind', {
    required: true,
    defaultValue: 'payment',
    ...options(['deposit', 'Deposit', 'blue'], ['payment', 'Payment', 'green'], ['refund', 'Refund', 'amber']),
  }),
  field('payment', 'paidOn', 'date', 'Date', { required: true, defaultValue: 'today' }),
  field('payment', 'amount', 'money', 'Amount', { required: true, ...KES }),
  field('payment', 'method', 'select', 'Paid by', {
    required: true,
    defaultValue: 'mpesa',
    ...options(['mpesa', 'M-Pesa', 'green'], ['cash', 'Cash'], ['bank', 'Bank transfer', 'blue'], ['cheque', 'Cheque']),
  }),
  field('payment', 'reference', 'text', 'Reference'),
  field('payment', 'net', 'money', 'Received', { ...KES, hidden: true }),
  define(`model:${NS}.paymentNet`, 'model', {
    name: 'What a payment adds',
    object: `${NS}.payment`,
    purpose: 'calculation',
    on: 'save',
    elements: [
      input('amount', 'money'),
      input('kind', 'text'),
      value('net', 'IF(ISBLANK(amount), NULL, IF(kind = "refund", MONEY(0 - AMOUNT(amount), "KES"), amount))'),
    ],
  }),
  define(`model:${NS}.paymentRules`, 'model', {
    name: 'Payment rules',
    object: `${NS}.payment`,
    purpose: 'validation',
    on: 'save',
    elements: [
      input('amount', 'money'),
      input('booking', { record: { status: 'text' } }),
      check('some', 'ISBLANK(amount) OR AMOUNT(amount) > 0', 'The amount must be more than nothing'),
      check('confirmed', 'IF(ISBLANK(booking), TRUE, booking.status <> "quote")', 'Confirm the booking before taking money for it'),
    ],
  }),
  define(`view:${NS}.payments`, 'view', {
    object: `${NS}.payment`,
    name: 'All payments',
    kind: 'table',
    elements: ['number', 'booking', 'kind', 'paidOn', 'amount', 'method', 'reference'].map((key) => ({ id: key, field: key })),
    sort: [{ field: 'paidOn', direction: 'desc' }],
  }),
  define(`layout:${NS}.payment`, 'layout', {
    name: 'Payment',
    template: 'standard',
    elements: [
      { id: 'about', kind: 'section', label: 'Payment' },
      ...shown('about', 'booking', 'kind', 'amount', 'paidOn', 'method', 'reference'),
      ...history,
    ],
  }),
  define(`document:${NS}.receipt`, 'document', {
    name: 'Receipt',
    object: `${NS}.payment`,
    party: { field: 'booking.customer', label: 'Customer', fields: ['phone', 'town'] },
    fields: [
      { field: 'paidOn', label: 'Date' },
      { field: 'kind' },
      { field: 'method' },
      { field: 'reference' },
      { field: 'booking.number', label: 'Booking' },
      { field: 'booking.event', label: 'Event' },
      { field: 'booking.balance', label: 'Balance now' },
    ],
    totals: [{ field: 'amount', label: 'Amount' }],
    notes: [{ text: 'Thank you.' }],
  }),
];
