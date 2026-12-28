import { check, define, type Entry, field, history, input, KES, NS, object, shown, value } from '../shared/build';

/**
 * A booked item. It takes from the item's stock while its booking is confirmed or out; what was handed
 * out stays taken until it is back, also after the last day.
 */
export const line: Entry[] = [
  object('line', 'Booked item', 'Booked items', {
    titleField: 'name',
    hidden: true,
    layout: `layout:${NS}.line`,
    capacity: {
      resource: 'item',
      quantity: 'held',
      from: 'booking.startsOn',
      to: 'booking.endsOn',
      limit: 'fit',
      while: { field: 'booking.status', in: ['confirmed', 'out'] },
      openWhile: ['out'],
    },
  }),
  field('line', 'booking', 'relation', 'Booking', { target: `${NS}.booking`, parent: true, required: true }),
  field('line', 'item', 'relation', 'Item', { target: `${NS}.item`, required: true }),
  // What the booked item is called wherever it is linked or opened.
  field('line', 'name', 'text', 'Name', { hidden: true, fillFrom: 'item.name' }),
  field('line', 'quantity', 'integer', 'How many', { required: true, defaultValue: 1 }),
  field('line', 'dailyRate', 'money', 'Price per day', { ...KES, fillFrom: 'item.dailyRate' }),
  field('line', 'perDay', 'money', 'Per day', KES),
  field('line', 'returned', 'integer', 'Back'),
  field('line', 'held', 'integer', 'Still out'),
  field('line', 'inRepair', 'integer', 'In repair', { hidden: true }),
  field('line', 'missing', 'integer', 'Missing', { hidden: true }),
  field('line', 'charges', 'money', 'Later charges', KES),
  define(`model:${NS}.lineTotals`, 'model', {
    name: 'Booked item totals',
    object: `${NS}.line`,
    purpose: 'calculation',
    on: 'save',
    aggregates: Object.fromEntries(
      [
        ['back', 'pieces'],
        ['repairing', 'inRepair'],
        ['gone', 'missing'],
        ['charged', 'charge'],
      ].map(([name, of]) => [
        name,
        { measure: 'sum', object: `${NS}.return`, field: of, where: [{ field: 'line', op: 'eq', this: 'id' }] },
      ]),
    ),
    emptyIsZero: ['quantity', 'back', 'repairing', 'gone'],
    elements: [
      input('quantity', 'number'),
      input('dailyRate', 'money'),
      input('back', 'number'),
      input('repairing', 'number'),
      input('gone', 'number'),
      input('charged', 'money'),
      value('perDay', 'IF(ISBLANK(dailyRate), NULL, dailyRate * quantity)'),
      value('returned', 'back'),
      value('held', 'quantity - back'),
      value('inRepair', 'repairing'),
      value('missing', 'gone'),
      value('charges', 'IF(ISBLANK(charged), MONEY(0, "KES"), charged)'),
      check('notMoreBack', 'back <= quantity', 'More would be back than was handed out'),
    ],
  }),
  define(`model:${NS}.lineRules`, 'model', {
    name: 'Booked item rules',
    object: `${NS}.line`,
    purpose: 'validation',
    on: 'save',
    elements: [
      input('quantity', 'number'),
      input('dailyRate', 'money'),
      check('some', 'ISBLANK(quantity) OR quantity >= 1', 'Book at least one'),
      check('rate', 'ISBLANK(dailyRate) OR AMOUNT(dailyRate) >= 0', 'The price per day cannot be less than nothing'),
    ],
  }),
  define(`layout:${NS}.line`, 'layout', {
    name: 'Booked item',
    template: 'standard',
    elements: [
      { id: 'about', kind: 'section', label: 'Booked item' },
      ...shown('about', 'booking', 'item', 'quantity', 'dailyRate', 'perDay'),
      { id: 'back', kind: 'section', label: 'Return' },
      ...shown('back', 'returned', 'held', 'charges'),
      { id: 'returnsTab', kind: 'tab', label: 'Returns' },
      {
        id: 'returns',
        kind: 'block',
        parent: 'returnsTab',
        block: 'related',
        object: `${NS}.return`,
        via: 'line',
        columns: ['returnedOn', 'good', 'damaged', 'missing', 'charge'],
      },
      ...history,
    ],
  }),
];
