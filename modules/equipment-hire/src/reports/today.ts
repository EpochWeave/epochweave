import { define, type Entry, NS } from '../shared/build';

const OUT = { field: 'status', op: 'eq', value: 'out' };
const day = (field: string, op: string, days = 0) => ({ field, op, value: { days } });
const count = (id: string, label: string, ...filter: unknown[]) => ({
  kind: 'groups',
  object: `${NS}.booking`,
  filter,
  measures: [{ id, label, op: 'count' }],
});

/** The first screen of the day: what is out, what comes back, what is late, and who owes. */
export const today: Entry = define(`report:${NS}.today`, 'report', {
  name: 'Today',
  description: 'What is out, due back and late, and the money still to come in.',
  icon: 'dashboard',
  front: true,
  period: 'none',
  datasets: {
    out: count('out', 'Bookings out', OUT),
    due: count('due', 'Due back today', OUT, day('endsOn', 'eq')),
    late: count('late', 'Overdue', OUT, day('endsOn', 'lt')),
    owed: {
      kind: 'groups',
      object: `${NS}.booking`,
      filter: [
        { field: 'status', op: 'in', value: ['confirmed', 'out', 'returned'] },
        { field: 'balance', op: 'gt', value: 0 },
      ],
      measures: [{ id: 'owed', label: 'Money owed', op: 'sum', field: 'balance' }],
    },
    comingBack: {
      kind: 'records',
      object: `${NS}.booking`,
      filter: [OUT, day('endsOn', 'lte', 1)],
      fields: ['number', 'customer', 'endsOn', 'held'],
      sort: { field: 'endsOn', direction: 'asc' },
      limit: 8,
    },
    goingOut: {
      kind: 'records',
      object: `${NS}.booking`,
      filter: [{ field: 'status', op: 'eq', value: 'confirmed' }, day('startsOn', 'lte', 7)],
      fields: ['number', 'customer', 'startsOn', 'total'],
      sort: { field: 'startsOn', direction: 'asc' },
      limit: 8,
    },
    itemsOut: {
      kind: 'groups',
      object: `${NS}.line`,
      filter: [
        { field: 'booking.status', op: 'eq', value: 'out' },
        { field: 'held', op: 'gt', value: 0 },
      ],
      dimensions: [{ id: 'item', label: 'Item', field: 'item' }],
      measures: [{ id: 'pieces', label: 'Pieces out', op: 'sum', field: 'held' }],
      sort: { by: 'pieces', direction: 'desc' },
      top: 8,
    },
    received: {
      kind: 'groups',
      object: `${NS}.payment`,
      filter: [day('paidOn', 'gt', -56)],
      dimensions: [{ id: 'week', label: 'Week', field: 'paidOn', bucket: 'week' }],
      measures: [{ id: 'received', label: 'Received', op: 'sum', field: 'net' }],
    },
  },
  elements: [
    { id: 'out', kind: 'kpi', dataset: 'out', width: 3, position: 1 },
    { id: 'due', kind: 'kpi', dataset: 'due', width: 3, position: 2 },
    { id: 'late', kind: 'kpi', dataset: 'late', width: 3, position: 3, options: { lowerIsBetter: true } },
    { id: 'owed', kind: 'kpi', dataset: 'owed', width: 3, position: 4 },
    { id: 'comingBack', kind: 'table', title: 'To come back by tomorrow', dataset: 'comingBack', width: 6, position: 5 },
    { id: 'goingOut', kind: 'table', title: 'Going out in the next 7 days', dataset: 'goingOut', width: 6, position: 6 },
    {
      id: 'itemsOut',
      kind: 'bar',
      title: 'Pieces out by item',
      dataset: 'itemsOut',
      width: 6,
      position: 7,
      colors: ['#b7791f'],
      options: { horizontal: true },
    },
    { id: 'received', kind: 'bar', title: 'Money received by week', dataset: 'received', width: 6, position: 8, colors: ['#2f6f64'] },
  ],
});
