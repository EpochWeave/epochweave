import { ACCOUNTANTS, clearDrafts, define, type Entry, f, field, NS, object, onlyWhen, options, type Props } from '../shared/build';

/** How a payment's ledger lines describe themselves. */
const PAYMENT_TEXT =
  'IF(record.direction = "received", "Payment received", "Payment sent") & IF(ISBLANK(record.reference), "", " " & record.reference)';

// ---------------------------------------------------------------------------------------------
// Payments and allocations
// ---------------------------------------------------------------------------------------------

export const payments: Entry[] = [
  object('payment', 'Payment', 'Payments', { titleField: 'number', icon: 'wallet', layout: `layout:${NS}.payment` }),
  field('payment', 'number', 'text', 'Number', {
    sequence: { pattern: 'PAY-{YYYY}-{####}', on: 'posted', date: 'date', patternSetting: 'accounting.paymentNumbering' },
  }),
  field('payment', 'direction', 'select', 'Direction', {
    required: true,
    ...options(['received', 'Received from a customer', 'green'], ['sent', 'Sent to a supplier', 'amber']),
  }),
  field('payment', 'contact', 'relation', 'Contact', { target: `${NS}.contact`, required: true }),
  field('payment', 'date', 'date', 'Date', { required: true }),
  // In any currency in use; kept in the company currency too, at the payment date's rate.
  field('payment', 'amount', 'money', 'Amount', { required: true, convert: { date: 'date' } }),
  field('payment', 'account', 'relation', 'Bank or cash account', { target: `${NS}.account`, required: true }),
  field('payment', 'reference', 'text', 'Reference'),
  field('payment', 'allocated', 'money', 'Allocated'),
  field('payment', 'unallocated', 'money', 'Not allocated'),
  field('payment', 'status', 'status', 'Status', options(['draft', 'Draft', 'gray'], ['posted', 'Posted', 'green'])),
  define(`flow:${NS}.payment`, 'flow', {
    object: `${NS}.payment`,
    field: 'status',
    name: 'Payment',
    initial: 'draft',
    states: {
      draft: { label: 'Draft', on: { post: { target: 'posted', label: 'Post', guard: `model:${NS}.paymentReady`, roles: ACCOUNTANTS } } },
      posted: { label: 'Posted', lock: true, type: 'final' },
    },
  }),
  define(`model:${NS}.paymentTotals`, 'model', {
    name: 'Payment totals',
    object: `${NS}.payment`,
    purpose: 'calculation',
    on: 'save',
    aggregates: {
      allocatedSum: { measure: 'sum', object: `${NS}.allocation`, field: 'amount', where: [{ field: 'payment', op: 'eq', this: 'id' }] },
    },
    elements: [
      { id: 'amount', kind: 'input', name: 'amount', type: 'money' },
      { id: 'allocatedSum', kind: 'input', name: 'allocatedSum', type: 'money' },
      { id: 'account', kind: 'input', name: 'account', type: { record: { group: 'text' } } },
      { id: 'allocated', kind: 'value', name: 'allocated', formula: 'allocatedSum' },
      {
        id: 'unallocated',
        kind: 'value',
        name: 'unallocated',
        formula: 'IF(ISBLANK(amount), NULL, IF(ISBLANK(allocatedSum), amount, amount - allocatedSum))',
      },
      {
        id: 'positive',
        kind: 'check',
        name: 'positive',
        formula: 'ISBLANK(amount) OR AMOUNT(amount) > 0',
        message: 'The amount must be more than zero',
      },
      {
        id: 'bank',
        kind: 'check',
        name: 'bank',
        formula: 'IF(ISBLANK(account), TRUE, account.group = "bankAndCash")',
        message: 'Pay from or into a bank or cash account',
      },
    ],
  }),
  define(`model:${NS}.paymentReady`, 'model', {
    name: 'Ready to post',
    object: `${NS}.payment`,
    purpose: 'validation',
    on: 'manual',
    aggregates: {
      allocatedSum: { measure: 'sum', object: `${NS}.allocation`, field: 'amount', where: [{ field: 'payment', op: 'eq', this: 'id' }] },
      entries: {
        measure: 'count',
        object: `${NS}.entry`,
        where: [
          { field: 'payment', op: 'eq', this: 'id' },
          { field: 'status', op: 'eq', value: 'posted' },
        ],
      },
    },
    elements: [
      { id: 'amount', kind: 'input', name: 'amount', type: 'money' },
      { id: 'allocatedSum', kind: 'input', name: 'allocatedSum', type: 'money' },
      { id: 'entries', kind: 'input', name: 'entries', type: 'number' },
      {
        id: 'withinAmount',
        kind: 'check',
        name: 'withinAmount',
        formula: 'ISBLANK(allocatedSum) OR allocatedSum <= amount',
        message: 'More is allocated than the payment',
      },
      { id: 'posted', kind: 'check', name: 'posted', formula: 'entries >= 1', message: 'Use Post payment: it posts to the ledger first' },
    ],
  }),

  object('allocation', 'Allocation', 'Allocations', { titleField: 'amount', hidden: true }),
  field('allocation', 'payment', 'relation', 'Payment', { target: `${NS}.payment`, parent: true, required: true }),
  // Counted on the document it pays, which stays locked.
  field('allocation', 'invoice', 'relation', 'Invoice', { target: `${NS}.invoice`, parent: true, lockWithParent: false }),
  field('allocation', 'bill', 'relation', 'Bill', { target: `${NS}.bill`, parent: true, lockWithParent: false }),
  field('allocation', 'amount', 'money', 'Amount', { required: true }),
  field('allocation', 'documentRate', 'decimal', 'Rate of the document', { scale: 6, hidden: true }),
  define(`model:${NS}.allocationRate`, 'model', {
    name: 'Allocation rate',
    description: 'The rate the paid document was posted at, so the receivable or payable is cleared at that rate.',
    object: `${NS}.allocation`,
    purpose: 'calculation',
    on: 'save',
    elements: [
      { id: 'invoice', kind: 'input', name: 'invoice', type: { record: { totalRate: 'number' } } },
      { id: 'bill', kind: 'input', name: 'bill', type: { record: { totalRate: 'number' } } },
      {
        id: 'documentRate',
        kind: 'value',
        name: 'documentRate',
        formula: 'IF(NOT ISBLANK(invoice), invoice.totalRate, IF(NOT ISBLANK(bill), bill.totalRate, NULL))',
      },
    ],
  }),
  define(`model:${NS}.allocationRules`, 'model', {
    name: 'Allocation rules',
    description: 'One document, of the payment’s contact and direction, open, and no more than it and the payment have left.',
    object: `${NS}.allocation`,
    purpose: 'validation',
    on: 'save',
    aggregates: {
      others: { measure: 'sum', object: `${NS}.allocation`, field: 'amount', where: [{ field: 'payment', op: 'eq', this: 'payment' }] },
    },
    elements: [
      { id: 'amount', kind: 'input', name: 'amount', type: 'money' },
      { id: 'others', kind: 'input', name: 'others', type: 'money' },
      { id: 'payment', kind: 'input', name: 'payment', type: { record: { amount: 'money', direction: 'text', contact: 'text' } } },
      { id: 'invoice', kind: 'input', name: 'invoice', type: { record: { balance: 'money', status: 'text', customer: 'text' } } },
      { id: 'bill', kind: 'input', name: 'bill', type: { record: { balance: 'money', status: 'text', supplier: 'text' } } },
      {
        id: 'one',
        kind: 'check',
        name: 'one',
        formula: 'ISBLANK(invoice) <> ISBLANK(bill)',
        message: 'Allocate to one invoice or one bill',
      },
      {
        id: 'positive',
        kind: 'check',
        name: 'positive',
        formula: 'ISBLANK(amount) OR AMOUNT(amount) > 0',
        message: 'The amount must be more than zero',
      },
      {
        id: 'direction',
        kind: 'check',
        name: 'direction',
        formula:
          'IF(ISBLANK(payment), TRUE, IF(ISBLANK(invoice), TRUE, payment.direction = "received") AND IF(ISBLANK(bill), TRUE, payment.direction = "sent"))',
        message: 'Money received pays invoices; money sent pays bills',
      },
      {
        id: 'contact',
        kind: 'check',
        name: 'contact',
        formula:
          'IF(ISBLANK(payment), TRUE, IF(ISBLANK(invoice), TRUE, invoice.customer = payment.contact) AND IF(ISBLANK(bill), TRUE, bill.supplier = payment.contact))',
        message: 'The document belongs to another contact',
      },
      {
        id: 'open',
        kind: 'check',
        name: 'open',
        formula: 'IF(ISBLANK(invoice), TRUE, invoice.status = "issued") AND IF(ISBLANK(bill), TRUE, bill.status = "approved")',
        message: 'Only issued invoices and approved bills can be paid',
      },
      {
        id: 'documentLeft',
        kind: 'check',
        name: 'documentLeft',
        formula:
          'ISBLANK(amount) OR (IF(ISBLANK(invoice) OR ISBLANK(invoice.balance), TRUE, CURRENCY(amount) <> CURRENCY(invoice.balance) OR amount <= invoice.balance) AND IF(ISBLANK(bill) OR ISBLANK(bill.balance), TRUE, CURRENCY(amount) <> CURRENCY(bill.balance) OR amount <= bill.balance))',
        message: 'That is more than is left to pay on it',
      },
      {
        id: 'paymentLeft',
        kind: 'check',
        name: 'paymentLeft',
        formula:
          'ISBLANK(amount) OR ISBLANK(payment) OR CURRENCY(amount) <> CURRENCY(payment.amount) OR (NOT ISBLANK(others) AND CURRENCY(others) <> CURRENCY(amount)) OR IF(ISBLANK(others), amount, others + amount) <= payment.amount',
        message: 'That is more than is left of the payment',
      },
      {
        id: 'sameCurrency',
        kind: 'check',
        name: 'sameCurrency',
        formula:
          'ISBLANK(amount) OR ((ISBLANK(payment) OR CURRENCY(amount) = CURRENCY(payment.amount)) AND (ISBLANK(invoice) OR CURRENCY(amount) = CURRENCY(invoice.balance)) AND (ISBLANK(bill) OR CURRENCY(amount) = CURRENCY(bill.balance)))',
        message: 'Pay a document in its own currency, from a payment in that currency',
      },
    ],
  }),
  define(`workflow:${NS}.payment.post`, 'workflow', {
    name: 'Post payment',
    description:
      'Posts the payment to the ledger (bank against receivables or payables), then updates the documents it pays and marks those with nothing left as paid.',
    trigger: { type: 'manual', object: `${NS}.payment` },
    steps: [
      onlyWhen(
        'fromDraft',
        'record.status = "draft"',
        [
          ...clearDrafts('stale', 'payment'),
          { id: 'journal', type: 'recordFind', object: `${NS}.journal`, filter: [{ field: 'kind', op: 'eq', value: 'bank' }], limit: 1 },
          {
            id: 'control',
            type: 'recordFind',
            object: `${NS}.account`,
            filter: [
              { field: 'role', op: 'eq', value: f('IF(record.direction = "received", "receivable", "payable")') },
              { field: 'archived', op: 'neq', value: true },
            ],
            limit: 1,
          },
          {
            id: 'allocations',
            type: 'recordFind',
            object: `${NS}.allocation`,
            filter: [{ field: 'payment', op: 'eq', value: f('record.id') }],
            limit: 100,
          },
          {
            id: 'entry',
            type: 'recordCreate',
            object: `${NS}.entry`,
            values: {
              date: f('record.date'),
              journal: f('FIRST(journal).id'),
              reference: f('record.reference'),
              memo: f('IF(record.direction = "received", "Payment received", "Payment sent")'),
              payment: f('record.id'),
            },
          },
          // The bank side, at the payment's rate.
          {
            id: 'bankLine',
            type: 'recordCreate',
            object: `${NS}.line`,
            values: {
              entry: f('entry.id'),
              account: f('record.account'),
              description: f(PAYMENT_TEXT),
              debitAmount: f('IF(record.direction = "received", record.amount, NULL)'),
              creditAmount: f('IF(record.direction = "sent", record.amount, NULL)'),
              rate: f('record.amountRate'),
            },
          },
          // Receivables or payables, each allocation at the rate its document was posted at...
          {
            id: 'clear',
            type: 'iterator',
            over: f('allocations'),
            steps: [
              {
                id: 'controlLine',
                type: 'recordCreate',
                object: `${NS}.line`,
                values: {
                  entry: f('entry.id'),
                  account: f('FIRST(control).id'),
                  description: f(PAYMENT_TEXT),
                  debitAmount: f('IF(record.direction = "sent", item.amount, NULL)'),
                  creditAmount: f('IF(record.direction = "received", item.amount, NULL)'),
                  rate: f('item.documentRate'),
                },
              },
            ],
          },
          // ...and what is not allocated (an advance) at the payment's rate.
          {
            id: 'advance',
            type: 'branch',
            branches: [
              {
                when: 'NOT ISBLANK(record.unallocated) AND AMOUNT(record.unallocated) > 0',
                steps: [
                  {
                    id: 'advanceLine',
                    type: 'recordCreate',
                    object: `${NS}.line`,
                    values: {
                      entry: f('entry.id'),
                      account: f('FIRST(control).id'),
                      description: f(`${PAYMENT_TEXT} & " (not allocated)"`),
                      debitAmount: f('IF(record.direction = "sent", record.unallocated, NULL)'),
                      creditAmount: f('IF(record.direction = "received", record.unallocated, NULL)'),
                      rate: f('record.amountRate'),
                    },
                  },
                ],
              },
            ],
          },
          // A foreign document paid at another rate leaves a difference in the company currency:
          // the exchange gain or loss realised on it.
          { id: 'posted', type: 'recordFind', object: `${NS}.entry`, filter: [{ field: 'id', op: 'eq', value: f('entry.id') }], limit: 1 },
          {
            id: 'exchange',
            type: 'branch',
            branches: [
              {
                when: 'NOT ISBLANK(FIRST(posted).difference) AND AMOUNT(FIRST(posted).difference) <> 0',
                steps: [
                  {
                    id: 'fxAccount',
                    type: 'recordFind',
                    object: `${NS}.account`,
                    filter: [
                      { field: 'role', op: 'eq', value: f('IF(AMOUNT(FIRST(posted).difference) > 0, "exchangeGain", "exchangeLoss")') },
                      { field: 'archived', op: 'neq', value: true },
                    ],
                    limit: 1,
                  },
                  {
                    id: 'fxLine',
                    type: 'recordCreate',
                    object: `${NS}.line`,
                    values: {
                      entry: f('entry.id'),
                      account: f('FIRST(fxAccount).id'),
                      description: f('IF(AMOUNT(FIRST(posted).difference) > 0, "Exchange gain", "Exchange loss")'),
                      creditAmount: f('IF(AMOUNT(FIRST(posted).difference) > 0, FIRST(posted).difference, NULL)'),
                      debitAmount: f(
                        'IF(AMOUNT(FIRST(posted).difference) < 0, MONEY(0 - AMOUNT(FIRST(posted).difference), CURRENCY(FIRST(posted).difference)), NULL)',
                      ),
                    },
                  },
                ],
              },
            ],
          },
          { id: 'postEntry', type: 'recordTransition', object: `${NS}.entry`, record: f('entry.id'), event: 'post' },
          { id: 'postPayment', type: 'recordTransition', object: `${NS}.payment`, record: f('record.id'), event: 'post' },
          {
            id: 'settle',
            type: 'iterator',
            over: f('allocations'),
            steps: [settleStep('invoice', 'issued'), settleStep('bill', 'approved')],
          },
        ],
        { object: `${NS}.payment`, event: 'post' },
      ),
    ],
  }),
  define(`layout:${NS}.payment`, 'layout', {
    name: 'Payment',
    template: 'standard',
    elements: [
      { id: 'stage', kind: 'section', stage: true, label: 'Status' },
      { id: 'details', kind: 'section', label: 'Payment' },
      { id: 'direction', kind: 'field', parent: 'details', field: 'direction' },
      { id: 'contact', kind: 'field', parent: 'details', field: 'contact' },
      { id: 'number', kind: 'field', parent: 'details', field: 'number' },
      { id: 'date', kind: 'field', parent: 'details', field: 'date' },
      { id: 'amount', kind: 'field', parent: 'details', field: 'amount' },
      { id: 'amountRate', kind: 'field', parent: 'details', field: 'amountRate' },
      { id: 'account', kind: 'field', parent: 'details', field: 'account' },
      { id: 'reference', kind: 'field', parent: 'details', field: 'reference' },
      { id: 'split', kind: 'section', label: 'Allocation' },
      { id: 'allocated', kind: 'field', parent: 'split', field: 'allocated' },
      { id: 'unallocated', kind: 'field', parent: 'split', field: 'unallocated' },
      { id: 'postMove', kind: 'action', action: 'transition', ref: 'post', hidden: true },
      {
        id: 'postRun',
        kind: 'action',
        action: 'workflow',
        ref: `workflow:${NS}.payment.post`,
        label: 'Post payment',
        showWhen: { stages: ['draft'] },
      },
      { id: 'allocationsTab', kind: 'tab', label: 'Allocations' },
      {
        id: 'allocations',
        kind: 'block',
        parent: 'allocationsTab',
        block: 'lines',
        columns: ['invoice', 'bill', 'amount'],
        totals: ['allocated'],
      },
      { id: 'ledgerTab', kind: 'tab', label: 'Ledger' },
      {
        id: 'ledger',
        kind: 'block',
        parent: 'ledgerTab',
        block: 'related',
        object: `${NS}.entry`,
        via: 'payment',
        columns: ['number', 'date', 'totalDebit', 'status'],
      },
      { id: 'historyTab', kind: 'tab', label: 'History' },
      { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
    ],
  }),
  field('entry', 'payment', 'relation', 'Payment', { target: `${NS}.payment`, unique: true }),
];

/** After a payment is posted: recalculate the document an allocation pays, and mark it paid when nothing is left. */
function settleStep(doc: 'invoice' | 'bill', open: string): Props {
  return {
    id: `${doc}Settle`,
    type: 'branch',
    branches: [
      {
        when: `NOT ISBLANK(item.${doc})`,
        steps: [
          { id: `${doc}Recalc`, type: 'command', command: 'records.recalculate', input: { object: `${NS}.${doc}`, id: f(`item.${doc}`) } },
          {
            id: `${doc}Done`,
            type: 'recordFind',
            object: `${NS}.${doc}`,
            filter: [
              { field: 'id', op: 'eq', value: f(`item.${doc}`) },
              { field: 'status', op: 'eq', value: open },
              { field: 'balance', op: 'eq', value: 0 },
            ],
            limit: 1,
          },
          {
            id: `${doc}Each`,
            type: 'iterator',
            over: f(`${doc}Done`),
            steps: [
              {
                id: `${doc}PaidOn`,
                type: 'recordUpdate',
                object: `${NS}.${doc}`,
                record: f('item.id'),
                values: { paidOn: f('record.date') },
              },
              { id: `${doc}Paid`, type: 'recordTransition', object: `${NS}.${doc}`, record: f('item.id'), event: 'settle' },
            ],
          },
        ],
      },
    ],
  };
}
