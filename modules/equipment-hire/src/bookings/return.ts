import { check, define, type Entry, field, history, input, KES, NS, object, shown, value } from '../shared/build';

/** The booked item a return belongs to, as its rules read it. */
const BOOKED = {
  record: {
    quantity: 'number',
    dailyRate: 'money',
    booking: { record: { startsOn: 'date', endsOn: 'date', status: 'text' } },
    item: { record: { replacementPrice: 'money' } },
  },
};

/** Pieces that came back on one day, or never will, and what that costs the customer. */
export const returns: Entry[] = [
  object('return', 'Return', 'Returns', { titleField: 'name', icon: 'undo-2', hidden: true, layout: `layout:${NS}.return` }),
  field('return', 'line', 'relation', 'Booked item', { target: `${NS}.line`, parent: true, required: true }),
  // Both from the booked item: what came back is called, and the booking that lists it.
  field('return', 'name', 'text', 'Name', { hidden: true, fillFrom: 'line.name' }),
  field('return', 'booking', 'relation', 'Booking', { target: `${NS}.booking`, hidden: true, fillFrom: 'line.booking' }),
  field('return', 'returnedOn', 'date', 'Returned on', { required: true, defaultValue: 'today' }),
  field('return', 'good', 'integer', 'In good order', { defaultValue: 0 }),
  field('return', 'damaged', 'integer', 'Damaged', { defaultValue: 0 }),
  field('return', 'missing', 'integer', 'Missing', { defaultValue: 0 }),
  field('return', 'damageCharge', 'money', 'Charge for damage', KES),
  field('return', 'photo', 'image', 'Photos', { maxFiles: 6 }),
  field('return', 'note', 'longText', 'What happened'),
  field('return', 'repaired', 'integer', 'Repaired since', { defaultValue: 0 }),
  field('return', 'pieces', 'integer', 'Pieces'),
  field('return', 'daysLate', 'integer', 'Days late'),
  field('return', 'lateCharge', 'money', 'Charge for lateness', KES),
  field('return', 'missingCharge', 'money', 'Charge for missing', KES),
  field('return', 'charge', 'money', 'Charge', KES),
  field('return', 'inRepair', 'integer', 'In repair', { hidden: true }),
  define(`model:${NS}.returnCharge`, 'model', {
    name: 'What a return costs',
    description: 'A day of hire for each day late, the replacement price of what is missing, and what was agreed for damage.',
    object: `${NS}.return`,
    purpose: 'calculation',
    on: 'save',
    emptyIsZero: ['good', 'damaged', 'missing', 'repaired'],
    elements: [
      input('line', BOOKED),
      input('returnedOn', 'date'),
      input('good', 'number'),
      input('damaged', 'number'),
      input('missing', 'number'),
      input('repaired', 'number'),
      input('damageCharge', 'money'),
      value('pieces', 'good + damaged + missing'),
      value('inRepair', 'damaged - repaired'),
      value(
        'daysLate',
        'IF(ISBLANK(returnedOn) OR ISBLANK(line), 0, IF(ISBLANK(line.booking), 0, MAX(0, DAYS(line.booking.endsOn, returnedOn))))',
      ),
      value(
        'lateCharge',
        'IF(daysLate = 0 OR ISBLANK(line), MONEY(0, "KES"), IF(ISBLANK(line.dailyRate), MONEY(0, "KES"), line.dailyRate * ((good + damaged) * daysLate)))',
      ),
      value(
        'missingCharge',
        'IF(missing = 0 OR ISBLANK(line), MONEY(0, "KES"), IF(ISBLANK(line.item), MONEY(0, "KES"), line.item.replacementPrice * missing))',
      ),
      value('charge', 'lateCharge + missingCharge + IF(ISBLANK(damageCharge), MONEY(0, "KES"), damageCharge)'),
      {
        id: 'ex',
        kind: 'example',
        name: 'Ten chairs two days late, one broken, one gone',
        asOf: '2027-01-10',
        input: {
          line: {
            quantity: '12',
            dailyRate: { amount: '50', currency: 'KES' },
            booking: { startsOn: '2027-01-02', endsOn: '2027-01-03', status: 'out' },
            item: { replacementPrice: { amount: '2500', currency: 'KES' } },
          },
          returnedOn: '2027-01-05',
          good: '9',
          damaged: '1',
          missing: '1',
          repaired: '0',
          damageCharge: { amount: '800', currency: 'KES' },
        },
        expect: { daysLate: '2', charge: { amount: '4300', currency: 'KES' } },
      },
    ],
  }),
  define(`model:${NS}.returnRules`, 'model', {
    name: 'Return rules',
    object: `${NS}.return`,
    purpose: 'validation',
    on: 'save',
    aggregates: {
      others: { measure: 'sum', object: `${NS}.return`, field: 'pieces', where: [{ field: 'line', op: 'eq', this: 'line' }] },
    },
    emptyIsZero: ['good', 'damaged', 'missing', 'repaired', 'others'],
    elements: [
      input('line', BOOKED),
      input('others', 'number'),
      input('returnedOn', 'date'),
      input('good', 'number'),
      input('damaged', 'number'),
      input('missing', 'number'),
      input('repaired', 'number'),
      input('damageCharge', 'money'),
      check(
        'counted',
        'good >= 0 AND damaged >= 0 AND missing >= 0 AND good + damaged + missing >= 1',
        'Say how many came back or are missing',
      ),
      check(
        'handedOut',
        'IF(ISBLANK(line), TRUE, IF(ISBLANK(line.booking), TRUE, line.booking.status = "out" OR line.booking.status = "returned" OR line.booking.status = "settled"))',
        'This booking was not handed out, so nothing can come back',
      ),
      check('enough', 'IF(ISBLANK(line), TRUE, others + good + damaged + missing <= line.quantity)', 'That is more than is still out'),
      check(
        'afterStart',
        'IF(ISBLANK(line) OR ISBLANK(returnedOn), TRUE, IF(ISBLANK(line.booking), TRUE, returnedOn >= line.booking.startsOn))',
        'The day of return is before the booking starts',
      ),
      check('repairs', 'repaired >= 0 AND repaired <= damaged', 'No more can be repaired than was damaged'),
      check('damage', 'ISBLANK(damageCharge) OR AMOUNT(damageCharge) >= 0', 'The charge for damage cannot be less than nothing'),
      check(
        'damageOfWhat',
        'ISBLANK(damageCharge) OR AMOUNT(damageCharge) = 0 OR damaged >= 1',
        'Say how many are damaged to charge for damage',
      ),
    ],
  }),
  define(`layout:${NS}.return`, 'layout', {
    name: 'Return',
    template: 'standard',
    elements: [
      { id: 'about', kind: 'section', label: 'Return' },
      ...shown('about', 'line', 'returnedOn', 'good', 'damaged', 'missing', 'note'),
      { id: 'cost', kind: 'section', label: 'Charge' },
      ...shown('cost', 'daysLate', 'lateCharge', 'missingCharge', 'damageCharge', 'charge'),
      { id: 'repair', kind: 'section', label: 'Damage' },
      ...shown('repair', 'photo', 'repaired'),
      ...history,
    ],
  }),
];
