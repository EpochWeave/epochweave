import { define, type Entry, field, history, input, KES, NS, object, options, shown, value } from '../shared/build';

/** Bookings that ask a customer for money, or give some back: all but quotes and what is settled. */
const RUNNING = ['confirmed', 'out', 'returned', 'cancelled'];

/** Who hires: a person or a company, and what they owe over all their bookings. */
export const customer: Entry[] = [
  object('customer', 'Customer', 'Customers', {
    sidebar: { position: 2 },
    titleField: 'name',
    icon: 'users',
    picture: { kind: 'person' },
    layout: `layout:${NS}.customer`,
  }),
  field('customer', 'name', 'text', 'Name', { required: true }),
  field(
    'customer',
    'kind',
    'select',
    'Kind',
    options(['person', 'Person'], ['company', 'Company', 'blue'], ['group', 'Church or group', 'green']),
  ),
  field('customer', 'phone', 'phone', 'Phone', { required: true }),
  field('customer', 'email', 'email', 'Email'),
  field('customer', 'town', 'text', 'Town'),
  field('customer', 'notes', 'longText', 'Notes'),
  field('customer', 'owes', 'money', 'Owes', KES),
  define(`model:${NS}.customerOwes`, 'model', {
    name: 'What a customer owes',
    object: `${NS}.customer`,
    purpose: 'calculation',
    on: 'save',
    aggregates: {
      balances: {
        measure: 'sum',
        object: `${NS}.booking`,
        field: 'balance',
        where: [
          { field: 'customer', op: 'eq', this: 'id' },
          { field: 'status', op: 'in', value: RUNNING },
        ],
      },
    },
    elements: [input('balances', 'money'), value('owes', 'IF(ISBLANK(balances), MONEY(0, "KES"), balances)')],
  }),
  define(`view:${NS}.customers`, 'view', {
    object: `${NS}.customer`,
    name: 'All customers',
    kind: 'table',
    elements: ['name', 'kind', 'phone', 'town', 'owes'].map((key) => ({ id: key, field: key })),
    sort: [{ field: 'name', direction: 'asc' }],
  }),
  define(`layout:${NS}.customer`, 'layout', {
    name: 'Customer',
    template: 'person',
    elements: [
      { id: 'contact', kind: 'section', label: 'Contact' },
      ...shown('contact', 'phone', 'email', 'town', 'kind'),
      { id: 'account', kind: 'section', label: 'Account' },
      ...shown('account', 'owes', 'notes'),
      { id: 'bookingsTab', kind: 'tab', label: 'Bookings' },
      {
        id: 'bookings',
        kind: 'block',
        parent: 'bookingsTab',
        block: 'related',
        object: `${NS}.booking`,
        via: 'customer',
        columns: ['number', 'event', 'startsOn', 'status', 'balance'],
      },
      ...history,
    ],
  }),
];
