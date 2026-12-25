import { ACCOUNTANTS, define, type Entry, field, NS, object, options } from '../shared/build';

// Fiscal periods
// ---------------------------------------------------------------------------------------------

export const periods: Entry[] = [
  object('period', 'Fiscal period', 'Fiscal periods', { titleField: 'name', icon: 'calendar-range' }),
  field('period', 'name', 'text', 'Name', { required: true }),
  field('period', 'start', 'date', 'Starts', { required: true }),
  field('period', 'end', 'date', 'Ends', { required: true }),
  field('period', 'status', 'status', 'Status', options(['open', 'Open', 'green'], ['closed', 'Closed', 'gray'])),
  define(`flow:${NS}.period`, 'flow', {
    object: `${NS}.period`,
    field: 'status',
    name: 'Fiscal period',
    initial: 'open',
    states: {
      open: { label: 'Open', on: { close: { target: 'closed', label: 'Close period', roles: ACCOUNTANTS } } },
      closed: { label: 'Closed', on: { reopen: { target: 'open', label: 'Reopen period', roles: ['owner', 'admin'] } } },
    },
  }),
  define(`model:${NS}.periodRules`, 'model', {
    name: 'Fiscal period rules',
    object: `${NS}.period`,
    purpose: 'validation',
    on: 'save',
    aggregates: {
      overlapping: {
        measure: 'count',
        object: `${NS}.period`,
        where: [
          { field: 'start', op: 'lte', this: 'end' },
          { field: 'end', op: 'gte', this: 'start' },
        ],
      },
    },
    elements: [
      { id: 'start', kind: 'input', name: 'start', type: 'date' },
      { id: 'end', kind: 'input', name: 'end', type: 'date' },
      { id: 'overlapping', kind: 'input', name: 'overlapping', type: 'number' },
      {
        id: 'order',
        kind: 'check',
        name: 'order',
        formula: 'ISBLANK(start) OR ISBLANK(end) OR start <= end',
        message: 'A period ends on or after it starts',
      },
      { id: 'alone', kind: 'check', name: 'alone', formula: 'overlapping = 0', message: 'Periods cannot overlap' },
    ],
  }),
];
