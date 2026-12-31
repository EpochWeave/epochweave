import type { BlueprintInput } from '@ew/composer/blueprint';

const kes = (n: number) => `${String(n)} KES`;

/** A garage: bays that hold one car at a time, stock, invoices that lock and are paid later, a move for one role. */
export const garage: BlueprintInput = {
  summary: 'A garage: bookings of bays, jobs with parts and labour, stock and invoices.',
  requirements: [
    { need: 'A bay takes one car at a time', by: ['Booking.limited'] },
    { need: 'Parts come off the stock', by: ['Part.In stock', 'Enough stock'] },
    { need: 'An invoice cannot be changed once issued, but can be paid', by: ['Issue', 'Invoice.Number'] },
    { need: 'Only the owner writes off an invoice', by: ['Write off'] },
  ],
  objects: [
    {
      name: 'Vehicle',
      plural: 'Vehicles',
      fields: [
        { name: 'Plate', type: 'text', required: true, unique: true },
        { name: 'Owner', type: 'text', required: true },
        { name: 'Photo', type: 'image' },
      ],
    },
    {
      name: 'Bay',
      plural: 'Bays',
      fields: [
        { name: 'Name', type: 'text', required: true },
        { name: 'Places', type: 'integer', required: true, startsWith: 1 },
      ],
    },
    {
      name: 'Booking',
      plural: 'Bookings',
      fields: [
        { name: 'Vehicle', type: 'relation', linksTo: 'Vehicle', required: true },
        { name: 'Bay', type: 'relation', linksTo: 'Bay', required: true },
        { name: 'From', type: 'datetime', required: true, remindDaysBefore: 1 },
        { name: 'Until', type: 'datetime', required: true },
        { name: 'Mechanic', type: 'person' },
      ],
      statusFlow: {
        name: 'Booking stages',
        start: 'Planned',
        states: [{ name: 'Planned' }, { name: 'Done', final: true }, { name: 'Cancelled', final: true }],
        moves: [
          { name: 'Finish', from: 'Planned', to: 'Done' },
          { name: 'Cancel', from: 'Planned', to: 'Cancelled' },
        ],
      },
      limited: { what: 'Bay', from: 'From', to: 'Until', stages: ['Planned', 'Done'] },
      rules: [
        {
          name: 'Ends after it starts',
          conditions: [{ field: 'Until', is: 'greater', otherField: 'From' }],
          message: 'The booking must end after it starts',
        },
      ],
    },
    {
      name: 'Part',
      plural: 'Parts',
      fields: [
        { name: 'Name', type: 'text', required: true },
        { name: 'Price', type: 'money', currency: 'KES', required: true },
        {
          name: 'In stock',
          type: 'integer',
          calculated: {
            formula: '[Bought] - [Used]',
            sums: [
              { name: 'Bought', of: 'Purchase', field: 'Pieces' },
              { name: 'Used', of: 'Invoice line', field: 'Pieces' },
            ],
            emptyIsZero: true,
          },
        },
        { name: 'Reorder at', type: 'integer', startsWith: 5 },
      ],
      rules: [
        {
          name: 'Enough stock',
          conditions: [{ field: 'In stock', is: 'greaterOrEqual', value: 0 }],
          message: 'There are not that many in stock',
        },
      ],
    },
    {
      name: 'Purchase',
      plural: 'Purchases',
      fields: [
        { name: 'Part', type: 'relation', linksTo: 'Part', required: true },
        { name: 'Pieces', type: 'integer', required: true },
        { name: 'Date', type: 'date', startsWith: 'today' },
      ],
    },
    {
      name: 'Invoice',
      plural: 'Invoices',
      fields: [
        { name: 'Number', type: 'text', numbered: { pattern: 'INV-{####}', when: 'Issued' } },
        { name: 'Vehicle', type: 'relation', linksTo: 'Vehicle', required: true },
        { name: 'Labour', type: 'money', currency: 'KES' },
        { name: 'Discount percent', type: 'decimal' },
        {
          name: 'Parts total',
          type: 'money',
          currency: 'KES',
          calculated: { formula: '[L]', sums: [{ name: 'L', of: 'Invoice line', field: 'Amount' }], emptyIsZero: true },
        },
        {
          name: 'Total',
          type: 'money',
          currency: 'KES',
          calculated: { formula: 'ROUND(([Parts total] + [Labour]) * (100 - [Discount percent]) / 100, 2)', emptyIsZero: true },
        },
        {
          name: 'Paid',
          type: 'money',
          currency: 'KES',
          calculated: { formula: '[L]', sums: [{ name: 'L', of: 'Payment', field: 'Amount' }], emptyIsZero: true },
        },
        { name: 'Balance', type: 'money', currency: 'KES', calculated: { formula: '[Total] - [Paid]', emptyIsZero: true } },
        { name: 'Size', type: 'select', options: ['Small', 'Big'] },
        { name: 'Note', type: 'longText', opensWhenLocked: true },
      ],
      statusFlow: {
        name: 'Invoice stages',
        start: 'Draft',
        states: [
          { name: 'Draft' },
          { name: 'Issued', locked: true },
          { name: 'Paid', final: true, locked: true },
          { name: 'Written off', final: true, locked: true },
        ],
        moves: [
          { name: 'Issue', from: 'Draft', to: 'Issued' },
          { name: 'Mark as paid', from: 'Issued', to: 'Paid' },
          { name: 'Write off', from: 'Issued', to: 'Written off', roles: ['Owner'] },
        ],
      },
      rules: [
        {
          name: 'Not empty',
          move: 'Issue',
          conditions: [{ field: 'Total', is: 'greater', value: 0 }],
          message: 'There is nothing to invoice',
        },
        {
          name: 'Fully paid',
          move: 'Mark as paid',
          conditions: [{ field: 'Balance', is: 'equal', value: 0 }],
          message: 'It is not fully paid',
        },
        {
          name: 'Not more than owed',
          conditions: [{ field: 'Balance', is: 'greaterOrEqual', value: 0 }],
          message: 'That is more than is owed',
        },
        {
          name: 'Discount in range',
          conditions: [{ field: 'Discount percent', is: 'lessOrEqual', value: 30 }],
          message: 'At most 30 percent',
        },
      ],
    },
    {
      name: 'Invoice line',
      plural: 'Invoice lines',
      fields: [
        { name: 'Invoice', type: 'relation', linksTo: 'Invoice', required: true, partOf: true },
        { name: 'Part', type: 'relation', linksTo: 'Part', required: true },
        { name: 'Pieces', type: 'integer', required: true, startsWith: 1 },
        { name: 'Price', type: 'money', currency: 'KES', copiedFrom: 'Part.Price' },
        { name: 'Amount', type: 'money', currency: 'KES', calculated: { formula: '[Pieces] * [Price]', emptyIsZero: true } },
      ],
    },
    {
      name: 'Payment',
      plural: 'Payments',
      fields: [
        { name: 'Invoice', type: 'relation', linksTo: 'Invoice', required: true, partOf: true, opensWhenLocked: true },
        { name: 'Amount', type: 'money', currency: 'KES', required: true },
      ],
    },
  ],
  scenarios: [
    {
      name: 'A bay for one car at a time',
      steps: [
        { do: 'create', object: 'Vehicle', as: 'v1', values: { Plate: 'KDA 100A', Owner: 'Wanjiru' } },
        { do: 'create', object: 'Bay', as: 'b1', values: { Name: 'Bay 1', Places: 1 } },
        {
          do: 'create',
          object: 'Booking',
          as: 'k1',
          values: { Vehicle: 'v1', Bay: 'b1', From: '2027-03-01T08:00:00Z', Until: '2027-03-01T10:00:00Z' },
        },
        {
          do: 'create',
          object: 'Booking',
          as: 'k2',
          values: { Vehicle: 'v1', Bay: 'b1', From: '2027-03-01T10:00:00Z', Until: '2027-03-01T11:00:00Z' },
        },
        {
          do: 'cannotCreate',
          object: 'Booking',
          as: 'k3',
          values: { Vehicle: 'v1', Bay: 'b1', From: '2027-03-01T09:30:00Z', Until: '2027-03-01T10:30:00Z' },
        },
        {
          do: 'cannotCreate',
          object: 'Booking',
          as: 'k4',
          because: 'Ends after it starts',
          values: { Vehicle: 'v1', Bay: 'b1', From: '2027-04-01T09:30:00Z', Until: '2027-04-01T08:30:00Z' },
        },
        { do: 'cannotCreate', object: 'Vehicle', as: 'v2', values: { Plate: 'KDA 100A', Owner: 'X' } },
      ],
    },
    {
      name: 'Invoice',
      steps: [
        { do: 'create', object: 'Vehicle', as: 'v1', values: { Plate: 'KDA 100A', Owner: 'Wanjiru' } },
        { do: 'create', object: 'Bay', as: 'b1', values: { Name: 'Bay 1', Places: 1 } },
        { do: 'create', object: 'Part', as: 'p1', values: { Name: 'Oil filter', Price: kes(1200) } },
        { do: 'create', object: 'Purchase', as: 'u1', values: { Part: 'p1', Pieces: 4 } },
        { do: 'check', record: 'p1', field: 'In stock', equals: 4 },
        { do: 'create', object: 'Invoice', as: 'i1', values: { Vehicle: 'v1', Labour: kes(3000), 'Discount percent': 10 } },
        { do: 'cannotCreate', object: 'Invoice line', as: 'l0', because: 'Enough stock', values: { Invoice: 'i1', Part: 'p1', Pieces: 5 } },
        { do: 'create', object: 'Invoice line', as: 'l1', values: { Invoice: 'i1', Part: 'p1', Pieces: 3 } },
        { do: 'check', record: 'l1', field: 'Amount', equals: kes(3600) },
        { do: 'check', record: 'p1', field: 'In stock', equals: 1 },
        { do: 'check', record: 'i1', field: 'Parts total', equals: kes(3600) },
        { do: 'check', record: 'i1', field: 'Total', equals: kes(5940) },
        { do: 'move', record: 'i1', move: 'Issue' },
        { do: 'check', record: 'i1', field: 'Number', equals: 'INV-0001' },
        { do: 'cannotUpdate', record: 'i1', values: { Labour: kes(1) } },
        { do: 'update', record: 'i1', values: { Note: 'Called' } },
        { do: 'create', object: 'Payment', as: 'y1', values: { Invoice: 'i1', Amount: kes(5000) } },
        { do: 'check', record: 'i1', field: 'Paid', equals: kes(5000) },
        { do: 'check', record: 'i1', field: 'Balance', equals: kes(940) },
        { do: 'cannotMove', record: 'i1', move: 'Mark as paid', because: 'Fully paid' },
        { do: 'cannotCreate', object: 'Payment', as: 'y2', because: 'Not more than owed', values: { Invoice: 'i1', Amount: kes(941) } },
        { do: 'create', object: 'Payment', as: 'y3', values: { Invoice: 'i1', Amount: kes(940) } },
        { do: 'move', record: 'i1', move: 'Mark as paid' },
      ],
    },
    {
      name: 'Refusals',
      steps: [
        { do: 'create', object: 'Vehicle', as: 'v1', values: { Plate: 'KDA 100A', Owner: 'Wanjiru' } },
        { do: 'create', object: 'Bay', as: 'b1', values: { Name: 'Bay 1', Places: 1 } },
        { do: 'create', object: 'Invoice', as: 'i1', values: { Vehicle: 'v1' } },
        { do: 'cannotMove', record: 'i1', move: 'Issue', because: 'Not empty' },
        { do: 'cannotUpdate', record: 'i1', values: { 'Discount percent': 31 }, because: 'Discount in range' },
      ],
    },
  ],
  reports: [{ name: 'Money in', parts: [{ title: 'Taken', of: 'Payments', show: 'number', measures: [{ is: 'sum', field: 'Amount' }] }] }],
};
