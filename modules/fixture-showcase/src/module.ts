import { defineModule, type LayerEntry } from '@ew/sdk';

/**
 * Test fixture: one module with every kind of record page and a custom screen, used to prove
 * record layouts, edit mode, calculated fields and screens end to end. Not a product module.
 *
 * - People and companies: generated person and company pages (no layout of their own).
 * - Leases: a standard layout with a stage list, stage checks and highlights.
 * - Invoices and quotes: one shared document layout; lines are calculated, totals sum the lines.
 * - Tickets: a work layout with a conversation of messages, photos and files.
 * - Products and sales: a till screen built from tiles and a basket.
 * - Sample data: a few linked records of most objects, with dates around today.
 */
const NS = 'fixtureshowcase';
type Props = Record<string, unknown>;
type Entry = LayerEntry & { op: 'define' };
type Kind = Entry['type'];

const object = (key: string, singular: string, plural: string, extra: Props = {}): Entry => ({
  op: 'define',
  id: `object:${NS}.${key}`,
  type: 'object',
  props: { key: `${NS}.${key}`, labelSingular: singular, labelPlural: plural, ...extra },
});
const field = (obj: string, key: string, fieldType: string, label: string, extra: Props = {}): Entry => ({
  op: 'define',
  id: `field:${NS}.${obj}.${key}`,
  type: 'field',
  props: { object: `${NS}.${obj}`, key, type: fieldType, label, ...extra },
});
const options = (...pairs: [string, string, string?][]): { options: Props[] } => ({
  options: pairs.map(([id, label, color]) => ({ id, label, ...(color !== undefined ? { color } : {}) })),
});
const KES = { currency: 'KES' };
const define = (id: string, type: Kind, props: Props): Entry => ({ op: 'define', id, type, props });

/** amount = price × quantity, once both are there. */
const lineAmount = (obj: string): Entry =>
  define(`model:${NS}.${obj}Amount`, 'model', {
    name: 'Line amount',
    object: `${NS}.${obj}`,
    purpose: 'calculation',
    on: 'save',
    elements: [
      { id: 'qty', kind: 'input', name: 'qty', type: 'number' },
      { id: 'price', kind: 'input', name: 'price', type: 'money' },
      { id: 'amount', kind: 'value', name: 'amount', formula: 'IF(ISBLANK(price) OR ISBLANK(qty), NULL, price * qty)' },
      {
        id: 'ex',
        kind: 'example',
        name: 'Three at 19.99',
        input: { qty: '3', price: { amount: '19.99', currency: 'KES' } },
        expect: { amount: { amount: '59.97', currency: 'KES' } },
      },
    ],
  });
/** total = the sum of the lines' amounts; lines = how many there are. */
const documentTotal = (obj: string, line: string): Entry =>
  define(`model:${NS}.${obj}Total`, 'model', {
    name: 'Document total',
    object: `${NS}.${obj}`,
    purpose: 'calculation',
    on: 'save',
    aggregates: {
      sumOfLines: { object: `${NS}.${line}`, measure: 'sum', field: 'amount', where: [{ field: obj, op: 'eq', this: 'id' }] },
      countOfLines: { object: `${NS}.${line}`, measure: 'count', where: [{ field: obj, op: 'eq', this: 'id' }] },
    },
    elements: [
      { id: 'sum', kind: 'input', name: 'sumOfLines', type: 'money' },
      { id: 'count', kind: 'input', name: 'countOfLines', type: 'number' },
      { id: 'total', kind: 'value', name: 'total', formula: 'sumOfLines' },
      { id: 'lines', kind: 'value', name: 'lineCount', formula: 'countOfLines' },
    ],
  });
const lineFields = (line: string, parent: string, parentLabel: string): Entry[] => [
  field(line, parent, 'relation', parentLabel, { target: `${NS}.${parent}`, parent: true, required: true }),
  field(line, 'description', 'text', 'Item', { required: true }),
  field(line, 'qty', 'integer', 'Quantity', { defaultValue: 1 }),
  field(line, 'price', 'money', 'Price', KES),
  field(line, 'amount', 'money', 'Amount', KES),
];

export default defineModule({
  manifest: {
    key: 'fixture-showcase',
    name: 'Fixture: every kind of record page',
    version: '1.0.0',
    tier: 'partner',
    description: 'Test fixture for record layouts, edit mode, calculated fields and screens.',
    publisher: 'EpochWeave tests',
  },
  layer: [
    // People and companies: picture objects with generated pages.
    object('company', 'Company', 'Companies', { titleField: 'name', icon: 'building', picture: { kind: 'company', field: 'logo' } }),
    field('company', 'name', 'text', 'Name', { required: true }),
    field(
      'company',
      'industry',
      'select',
      'Industry',
      options(['retail', 'Retail', 'blue'], ['health', 'Health', 'green'], ['property', 'Property', 'amber']),
    ),
    field('company', 'website', 'url', 'Website'),
    field('company', 'logo', 'url', 'Logo'),
    object('person', 'Person', 'People', { titleField: 'name', icon: 'user', picture: { kind: 'person', field: 'photo' } }),
    field('person', 'name', 'text', 'Name', { required: true }),
    field('person', 'email', 'email', 'Email'),
    field('person', 'phone', 'phone', 'Phone'),
    field('person', 'company', 'relation', 'Company', { target: `${NS}.company` }),
    field(
      'person',
      'standing',
      'select',
      'Standing',
      options(['good', 'Good standing', 'green'], ['watch', 'On watch', 'amber'], ['blocked', 'Blocked', 'red']),
    ),
    field('person', 'since', 'date', 'Customer since'),
    field('person', 'photo', 'url', 'Photo'),

    // Leases: a standard layout with stages and what the next move needs.
    object('lease', 'Lease', 'Leases', { titleField: 'unit', icon: 'file-text', layout: `layout:${NS}.lease` }),
    field('lease', 'unit', 'text', 'Unit', { required: true }),
    field('lease', 'tenant', 'relation', 'Tenant', { target: `${NS}.person` }),
    field('lease', 'rent', 'money', 'Monthly rent', KES),
    field('lease', 'deposit', 'money', 'Deposit', KES),
    field('lease', 'start', 'date', 'Start date'),
    field('lease', 'end', 'date', 'End date'),
    field('lease', 'kind', 'select', 'Kind', options(['flat', 'Flat'], ['house', 'House'], ['shop', 'Shop'])),
    field('lease', 'pets', 'boolean', 'Pets allowed'),
    field('lease', 'keysReturned', 'boolean', 'Keys returned'),
    field('lease', 'depositReturned', 'boolean', 'Deposit returned'),
    field('lease', 'status', 'status', 'Stage', options(['draft', 'Draft'], ['signed', 'Signed', 'green'], ['ended', 'Ended'])),
    define(`flow:${NS}.lease`, 'flow', {
      object: `${NS}.lease`,
      field: 'status',
      name: 'Lease',
      initial: 'draft',
      states: {
        draft: { on: { sign: { target: 'signed', label: 'Sign lease' } } },
        signed: { on: { end: { target: 'ended', label: 'End lease', guard: `model:${NS}.readyToEnd` } } },
        ended: { type: 'final' },
      },
    }),
    define(`model:${NS}.readyToEnd`, 'model', {
      name: 'Ready to end',
      object: `${NS}.lease`,
      purpose: 'validation',
      on: 'manual',
      elements: [
        { id: 'keys', kind: 'input', name: 'keysReturned', type: 'bool' },
        { id: 'dep', kind: 'input', name: 'depositReturned', type: 'bool' },
        { id: 'k', kind: 'check', name: 'keys', formula: 'keysReturned = TRUE', message: 'Keys not returned yet' },
        { id: 'd', kind: 'check', name: 'deposit', formula: 'depositReturned = TRUE', message: 'Deposit not returned yet' },
      ],
    }),
    define(`model:${NS}.leaseRules`, 'model', {
      name: 'Lease rules',
      object: `${NS}.lease`,
      purpose: 'validation',
      on: 'save',
      elements: [
        { id: 'rent', kind: 'input', name: 'rent', type: 'money' },
        {
          id: 'c',
          kind: 'check',
          name: 'positive',
          formula: 'ISBLANK(rent) OR rent > MONEY(0, CURRENCY(rent))',
          message: 'The rent must be more than 0',
        },
      ],
    }),
    define(`layout:${NS}.lease`, 'layout', {
      name: 'Lease page',
      template: 'standard',
      elements: [
        { id: 'stage', kind: 'section', stage: true, label: 'Stage' },
        { id: 'terms', kind: 'section', label: 'Lease terms' },
        { id: 'rent', kind: 'field', parent: 'terms', field: 'rent' },
        { id: 'deposit', kind: 'field', parent: 'terms', field: 'deposit' },
        { id: 'start', kind: 'field', parent: 'terms', field: 'start' },
        { id: 'end', kind: 'field', parent: 'terms', field: 'end' },
        { id: 'kind', kind: 'field', parent: 'terms', field: 'kind' },
        { id: 'pets', kind: 'field', parent: 'terms', field: 'pets' },
        { id: 'people', kind: 'section', label: 'People' },
        { id: 'tenant', kind: 'field', parent: 'people', field: 'tenant' },
        { id: 'handover', kind: 'section', label: 'Handover' },
        { id: 'keys', kind: 'field', parent: 'handover', field: 'keysReturned' },
        { id: 'depositBack', kind: 'field', parent: 'handover', field: 'depositReturned' },
        { id: 'overview', kind: 'tab', label: 'Overview' },
        {
          id: 'figures',
          kind: 'block',
          parent: 'overview',
          block: 'highlights',
          figures: [
            { id: 'rent', field: 'rent' },
            { id: 'deposit', field: 'deposit' },
            { id: 'start', field: 'start' },
          ],
        },
        { id: 'history', kind: 'block', parent: 'overview', block: 'timeline' },
        { id: 'automation', kind: 'tab', label: 'Workflow runs' },
        { id: 'runs', kind: 'block', parent: 'automation', block: 'runs' },
      ],
    }),

    // Invoices and quotes share one document layout.
    object('invoice', 'Invoice', 'Invoices', { titleField: 'number', icon: 'receipt', layout: `layout:${NS}.document` }),
    field('invoice', 'number', 'text', 'Number', { required: true }),
    field('invoice', 'customer', 'relation', 'Customer', { target: `${NS}.person` }),
    field('invoice', 'issued', 'date', 'Issue date'),
    field('invoice', 'due', 'date', 'Due date'),
    field('invoice', 'total', 'money', 'Total', KES),
    field('invoice', 'lineCount', 'integer', 'Lines'),
    field('invoice', 'status', 'status', 'Stage', options(['draft', 'Draft'], ['sent', 'Sent', 'blue'], ['paid', 'Paid', 'green'])),
    define(`flow:${NS}.invoice`, 'flow', {
      object: `${NS}.invoice`,
      field: 'status',
      name: 'Invoice',
      initial: 'draft',
      states: {
        draft: { on: { send: { target: 'sent', label: 'Send' } } },
        sent: { on: { pay: { target: 'paid', label: 'Record payment' } } },
        paid: { type: 'final' },
      },
    }),
    object('invoiceLine', 'Invoice line', 'Invoice lines', { titleField: 'description', hidden: true }),
    ...lineFields('invoiceLine', 'invoice', 'Invoice'),
    lineAmount('invoiceLine'),
    documentTotal('invoice', 'invoiceLine'),
    object('quote', 'Quote', 'Quotes', { titleField: 'number', icon: 'file-check', layout: `layout:${NS}.document` }),
    field('quote', 'number', 'text', 'Number', { required: true }),
    field('quote', 'customer', 'relation', 'Customer', { target: `${NS}.person` }),
    field('quote', 'issued', 'date', 'Issue date'),
    field('quote', 'validUntil', 'date', 'Valid until'),
    field('quote', 'total', 'money', 'Total', KES),
    field('quote', 'lineCount', 'integer', 'Lines'),
    field(
      'quote',
      'status',
      'status',
      'Stage',
      options(['draft', 'Draft'], ['sent', 'Sent', 'blue'], ['accepted', 'Accepted', 'green'], ['declined', 'Declined', 'red']),
    ),
    define(`flow:${NS}.quote`, 'flow', {
      object: `${NS}.quote`,
      field: 'status',
      name: 'Quote',
      initial: 'draft',
      states: {
        draft: { on: { send: { target: 'sent', label: 'Send' } } },
        sent: { on: { accept: { target: 'accepted', label: 'Mark accepted' }, decline: { target: 'declined', label: 'Mark declined' } } },
        accepted: { type: 'final' },
        declined: { type: 'final' },
      },
    }),
    object('quoteLine', 'Quote line', 'Quote lines', { titleField: 'description', hidden: true }),
    ...lineFields('quoteLine', 'quote', 'Quote'),
    lineAmount('quoteLine'),
    documentTotal('quote', 'quoteLine'),
    define(`document:${NS}.quote`, 'document', {
      name: 'Quote',
      object: `${NS}.quote`,
      party: { field: 'customer', label: 'For', fields: ['phone', 'email'] },
      fields: [{ field: 'issued', label: 'Date' }, { field: 'validUntil' }],
      lines: {
        object: `${NS}.quoteLine`,
        via: 'quote',
        columns: [{ field: 'description', label: 'Item' }, { field: 'qty' }, { field: 'price' }, { field: 'amount' }],
      },
      totals: [{ field: 'total' }],
      notes: [{ label: 'Terms', text: 'Half when you accept, the rest on delivery.' }],
      signatures: ['Accepted by'],
    }),
    define(`document:${NS}.receipt`, 'document', {
      name: 'Receipt',
      object: `${NS}.invoice`,
      stages: ['paid'],
      party: { field: 'customer', label: 'Received from' },
      fields: [{ field: 'issued', label: 'Invoice date' }],
      totals: [{ field: 'total', label: 'Paid' }],
    }),
    define(`layout:${NS}.document`, 'layout', {
      name: 'Document',
      template: 'document',
      elements: [
        { id: 'stage', kind: 'section', stage: true, label: 'Stage' },
        { id: 'details', kind: 'section', label: 'Details' },
        { id: 'customer', kind: 'field', parent: 'details', field: 'customer' },
        { id: 'issued', kind: 'field', parent: 'details', field: 'issued' },
        { id: 'due', kind: 'field', parent: 'details', field: 'due' },
        { id: 'validUntil', kind: 'field', parent: 'details', field: 'validUntil' },
        { id: 'money', kind: 'section', label: 'Totals' },
        { id: 'total', kind: 'field', parent: 'money', field: 'total' },
        { id: 'lineCount', kind: 'field', parent: 'money', field: 'lineCount' },
        { id: 'documentTab', kind: 'tab', label: 'Document' },
        {
          id: 'paper',
          kind: 'block',
          parent: 'documentTab',
          block: 'document',
          fields: ['customer', 'issued', 'due', 'validUntil'],
          totals: ['total'],
        },
        { id: 'linesTab', kind: 'tab', label: 'Lines' },
        { id: 'lines', kind: 'block', parent: 'linesTab', block: 'lines', totals: ['total'] },
        { id: 'historyTab', kind: 'tab', label: 'History' },
        { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
      ],
    }),

    // Tickets: a work item with a conversation.
    object('ticket', 'Ticket', 'Tickets', { titleField: 'subject', icon: 'life-buoy', layout: `layout:${NS}.ticket` }),
    field('ticket', 'subject', 'text', 'Subject', { required: true }),
    field('ticket', 'requester', 'relation', 'Requester', { target: `${NS}.person` }),
    field('ticket', 'priority', 'select', 'Priority', options(['low', 'Low'], ['normal', 'Normal', 'blue'], ['urgent', 'Urgent', 'red'])),
    field(
      'ticket',
      'status',
      'status',
      'Stage',
      options(['open', 'Open', 'blue'], ['waiting', 'Waiting on customer', 'amber'], ['solved', 'Solved', 'green']),
    ),
    field('ticket', 'photos', 'image', 'Photos', { maxFiles: 3 }),
    field('ticket', 'papers', 'file', 'Papers'),
    define(`flow:${NS}.ticket`, 'flow', {
      object: `${NS}.ticket`,
      field: 'status',
      name: 'Ticket',
      initial: 'open',
      states: {
        open: { on: { wait: { target: 'waiting', label: 'Wait for customer' }, solve: { target: 'solved', label: 'Solve' } } },
        waiting: { on: { reopen: { target: 'open', label: 'Reopen' }, solve: { target: 'solved', label: 'Solve' } } },
        solved: { on: { reopen: { target: 'open', label: 'Reopen' } } },
      },
    }),
    object('message', 'Message', 'Messages', { titleField: 'body', hidden: true }),
    field('message', 'ticket', 'relation', 'Ticket', { target: `${NS}.ticket`, parent: true, required: true }),
    field('message', 'body', 'longText', 'Message', { required: true }),
    define(`layout:${NS}.ticket`, 'layout', {
      name: 'Ticket page',
      template: 'work',
      elements: [
        { id: 'stage', kind: 'section', stage: true, label: 'Stage' },
        { id: 'details', kind: 'section', label: 'Details' },
        { id: 'requester', kind: 'field', parent: 'details', field: 'requester' },
        { id: 'priority', kind: 'field', parent: 'details', field: 'priority' },
        { id: 'photos', kind: 'field', parent: 'details', field: 'photos' },
        { id: 'papers', kind: 'field', parent: 'details', field: 'papers' },
        { id: 'talk', kind: 'tab', label: 'Conversation' },
        { id: 'conversation', kind: 'block', parent: 'talk', block: 'conversation' },
        { id: 'historyTab', kind: 'tab', label: 'History' },
        { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
      ],
    }),

    // Products and sales, and a till screen.
    object('product', 'Product', 'Products', { titleField: 'name', icon: 'package' }),
    field('product', 'name', 'text', 'Name', { required: true }),
    field('product', 'price', 'money', 'Price', KES),
    field(
      'product',
      'category',
      'select',
      'Category',
      options(['bakery', 'Bakery'], ['dairy', 'Dairy'], ['dry', 'Dry goods'], ['household', 'Household']),
    ),
    object('sale', 'Sale', 'Sales', { titleField: 'reference', icon: 'shopping-cart' }),
    field('sale', 'reference', 'text', 'Reference'),
    field('sale', 'total', 'money', 'Total', KES),
    field('sale', 'lineCount', 'integer', 'Items'),
    field(
      'sale',
      'status',
      'status',
      'Stage',
      options(['open', 'Open', 'amber'], ['paidMpesa', 'Paid by M-Pesa', 'green'], ['paidCash', 'Paid in cash', 'green']),
    ),
    define(`flow:${NS}.sale`, 'flow', {
      object: `${NS}.sale`,
      field: 'status',
      name: 'Sale',
      initial: 'open',
      states: {
        open: { on: { payMpesa: { target: 'paidMpesa', label: 'M-Pesa' }, payCash: { target: 'paidCash', label: 'Cash' } } },
        paidMpesa: { type: 'final' },
        paidCash: { type: 'final' },
      },
    }),
    object('saleLine', 'Sale line', 'Sale lines', { titleField: 'product', hidden: true }),
    field('saleLine', 'sale', 'relation', 'Sale', { target: `${NS}.sale`, parent: true, required: true }),
    field('saleLine', 'product', 'relation', 'Product', { target: `${NS}.product`, required: true }),
    field('saleLine', 'qty', 'integer', 'Quantity', { defaultValue: 1 }),
    field('saleLine', 'amount', 'money', 'Amount', KES),
    define(`model:${NS}.saleLineAmount`, 'model', {
      name: 'Sale line amount',
      object: `${NS}.saleLine`,
      purpose: 'calculation',
      on: 'save',
      elements: [
        { id: 'product', kind: 'input', name: 'product', type: { record: { price: 'money' } } },
        { id: 'qty', kind: 'input', name: 'qty', type: 'number' },
        { id: 'amount', kind: 'value', name: 'amount', formula: 'IF(ISBLANK(product) OR ISBLANK(qty), NULL, product.price * qty)' },
      ],
    }),
    documentTotal('sale', 'saleLine'),
    define(`screen:${NS}.till`, 'screen', {
      name: 'Till',
      icon: 'store',
      elements: [
        { id: 'products', kind: 'tiles', object: `${NS}.product`, subtitle: 'price', groupBy: 'category' },
        {
          id: 'basket',
          kind: 'basket',
          label: 'Sale',
          object: `${NS}.sale`,
          total: 'total',
          lines: { object: `${NS}.saleLine`, via: 'sale', item: 'product', quantity: 'qty' },
          events: ['payMpesa', 'payCash'],
        },
      ],
    }),

    // Views the module ships.
    define(`view:${NS}.ticketBoard`, 'view', {
      object: `${NS}.ticket`,
      name: 'Board',
      kind: 'kanban',
      groupBy: 'status',
      elements: [
        { id: 'subject', field: 'subject' },
        { id: 'requester', field: 'requester' },
        { id: 'priority', field: 'priority' },
      ],
    }),

    define(`sample:${NS}.demo`, 'sample', {
      name: 'A small landlord',
      description: 'People, a lease, invoices with lines and a ticket.',
      elements: [
        { id: 'nyali', object: `${NS}.company`, values: { name: 'Nyali Homes (sample)', industry: 'property' } },
        {
          id: 'amina',
          object: `${NS}.person`,
          values: { name: 'Amina Otieno (sample)', email: 'amina@example.com', company: { $ref: 'nyali' }, since: { $day: -200 } },
        },
        { id: 'brian', object: `${NS}.person`, values: { name: 'Brian Mwangi (sample)', email: 'brian@example.com' } },
        {
          id: 'lease',
          object: `${NS}.lease`,
          values: {
            unit: 'A4 (sample)',
            tenant: { $ref: 'amina' },
            rent: { amount: '45000', currency: 'KES' },
            start: { $day: -90 },
            end: { $day: 275 },
          },
          events: ['sign'],
        },
        {
          id: 'inv1',
          object: `${NS}.invoice`,
          values: { number: 'S-1', customer: { $ref: 'amina' }, issued: { $day: -20 }, due: { $day: 10 } },
        },
        {
          id: 'inv1-rent',
          object: `${NS}.invoiceLine`,
          values: { invoice: { $ref: 'inv1' }, description: 'Rent', price: { amount: '45000', currency: 'KES' } },
        },
        {
          id: 'inv1-water',
          object: `${NS}.invoiceLine`,
          values: { invoice: { $ref: 'inv1' }, description: 'Water', qty: 3, price: { amount: '350.50', currency: 'KES' } },
        },
        { id: 'inv1-paid', change: 'inv1', events: ['send', 'pay'] },
        {
          id: 'inv2',
          object: `${NS}.invoice`,
          values: { number: 'S-2', customer: { $ref: 'brian' }, issued: { $day: -2 }, due: { $day: 28 } },
          events: ['send'],
        },
        {
          id: 'ticket',
          object: `${NS}.ticket`,
          values: {
            subject: 'Leaking tap (sample)',
            requester: { $ref: 'amina' },
            priority: 'urgent',
            photos: { $file: 'samples/tap.jpg' },
          },
        },
        { id: 'message', object: `${NS}.message`, values: { ticket: { $ref: 'ticket' }, body: 'The kitchen tap drips.' } },
      ],
    }),
  ],
});
