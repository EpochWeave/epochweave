import {
  ACCOUNTANTS,
  BASE,
  baseCurrency,
  clearDrafts,
  define,
  f,
  field,
  NS,
  object,
  onlyWhen,
  options,
  type Entry,
  type Props,
} from '../shared/build';

/**
 * Revaluation of open foreign balances (spec section 3, phase D). On a date, every invoice and bill
 * in another currency that is still open on that date, and every ledger account held in another
 * currency, is valued again at that date's rate. The difference from what the ledger carries (the
 * document's rate, or the rates its lines were posted at) is booked as an unrealised exchange gain
 * or loss, and reversed the next day, so the next revaluation, or the payment's realised difference,
 * starts again from the carried amounts.
 */

const rv = `${NS}.revaluation`;
const rvLine = `${NS}.revaluationLine`;

/** A workflow step's list may be cut at 100; a revaluation must see every balance or none. */
const MAX = 100;

/** One side of a line from a signed company-currency amount: a debit when above zero. */
const sides = (x: string): Props => ({
  debitAmount: f(`IF(AMOUNT(${x}) > 0, ${x}, NULL)`),
  creditAmount: f(`IF(AMOUNT(${x}) < 0, MONEY(0 - AMOUNT(${x}), CURRENCY(${x})), NULL)`),
});

/** Open invoices or bills in another currency on the revaluation date, with what was paid by then. */
function documents(doc: 'invoice' | 'bill', open: string, kind: 'receivable' | 'payable'): Props[] {
  const foreign = [
    { field: 'date', op: 'lte', value: f('record.date') },
    // A document in the company currency carries rate 1 (or none); nothing to revalue.
    { field: 'totalRate', op: 'neq', value: 1 },
  ];
  // Open now, or settled only after the revaluation date.
  const lists: [string, Props[]][] = [
    [`${doc}sOpen`, [{ field: 'status', op: 'eq', value: open }, ...foreign]],
    [`${doc}sLater`, [{ field: 'status', op: 'eq', value: 'paid' }, { field: 'paidOn', op: 'gt', value: f('record.date') }, ...foreign]],
  ];
  const steps: Props[] = [];
  for (const [id, filter] of lists) {
    steps.push(
      { id: `${id}Count`, type: 'recordGroups', object: `${NS}.${doc}`, groupBy: [], sums: ['total'], filter, limit: 1 },
      {
        id: `${id}TooMany`,
        type: 'branch',
        branches: [
          {
            when: `COUNT(${id}Count) > 0 AND FIRST(${id}Count).count > ${MAX}`,
            steps: [
              {
                id: `${id}Refuse`,
                type: 'fail',
                message: `More than ${MAX} ${doc}s in other currencies are open on this date; a revaluation handles up to ${MAX} of each`,
              },
            ],
          },
        ],
      },
      { id, type: 'recordFind', object: `${NS}.${doc}`, filter, limit: MAX },
    );
  }
  steps.push(
    // What was paid on each document by the revaluation date (payments after it do not count).
    {
      id: `${doc}Paid`,
      type: 'recordGroups',
      object: `${NS}.allocation`,
      groupBy: [{ field: doc, as: 'doc' }],
      sums: ['amount'],
      filter: [
        { field: doc, op: 'isNull', value: false },
        { field: 'payment.status', op: 'eq', value: 'posted' },
        { field: 'payment.date', op: 'lte', value: f('record.date') },
        { field: `${doc}.totalRate`, op: 'neq', value: 1 },
        { field: `${doc}.status`, op: 'in', value: [open, 'paid'] },
      ],
      limit: MAX,
    },
  );
  for (const [id] of lists) {
    const paid = `FIRST(FILTER(${doc}Paid, p => p.doc = item.id))`;
    const left = `IF(COUNT(FILTER(${doc}Paid, p => p.doc = item.id)) = 0, item.total, item.total - ${paid}.amount)`;
    steps.push({
      id: `${id}Lines`,
      type: 'iterator',
      over: f(id),
      steps: [
        {
          id: `${id}Line`,
          type: 'branch',
          branches: [
            {
              when: `CURRENCY(item.total) <> CURRENCY(item.totalBase) AND AMOUNT(${left}) <> 0`,
              steps: [
                {
                  id: `${id}Add`,
                  type: 'recordCreate',
                  object: rvLine,
                  values: {
                    revaluation: f('record.id'),
                    kind,
                    [doc]: f('item.id'),
                    account: f(`FIRST(${kind}).id`),
                    description: f(`"${doc === 'invoice' ? 'Invoice' : 'Bill'} " & item.number`),
                    open: f(left),
                    // Carried at the rate the document was posted at.
                    carrying: f(`MONEY(ROUND(AMOUNT(${left}) * item.totalRate, 0.01, "half-up"), CURRENCY(item.totalBase))`),
                  },
                },
              ],
            },
          ],
        },
      ],
    });
  }
  return steps;
}

export const revaluation: Entry[] = [
  object('revaluation', 'Revaluation', 'Revaluations', {
    sidebar: { group: 'Ledger', position: 6 },
    titleField: 'name',
    icon: 'arrow-left-right',
    layout: `layout:${rv}`,
  }),
  field('revaluation', 'name', 'text', 'Name', { required: true, description: 'For example “December 2026”' }),
  field('revaluation', 'date', 'date', 'Date', { required: true, description: 'Balances open on this day, at this day’s rates' }),
  field('revaluation', 'entry', 'relation', 'Entry', { target: `${NS}.entry` }),
  field('revaluation', 'reversalEntry', 'relation', 'Reversed by', { target: `${NS}.entry` }),
  field('revaluation', 'notes', 'longText', 'Notes', { editableWhenLocked: true }),
  field('revaluation', 'status', 'status', 'Status', options(['draft', 'Draft', 'gray'], ['posted', 'Posted', 'green'])),

  object('revaluationLine', 'Revaluation line', 'Revaluation lines', { titleField: 'description', icon: 'arrow-left-right' }),
  field('revaluationLine', 'revaluation', 'relation', 'Revaluation', { target: rv, parent: true, required: true }),
  field(
    'revaluationLine',
    'kind',
    'select',
    'Kind',
    options(['receivable', 'Invoice'], ['payable', 'Bill'], ['account', 'Account in another currency']),
  ),
  field('revaluationLine', 'invoice', 'relation', 'Invoice', { target: `${NS}.invoice` }),
  field('revaluationLine', 'bill', 'relation', 'Bill', { target: `${NS}.bill` }),
  field('revaluationLine', 'account', 'relation', 'Account', { target: `${NS}.account`, required: true }),
  field('revaluationLine', 'description', 'text', 'Description'),
  field('revaluationLine', 'open', 'money', 'Open amount'),
  field('revaluationLine', 'carrying', 'money', 'Carried at'),
  field('revaluationLine', 'closingRate', 'decimal', 'Rate on the day', { scale: 6 }),
  field('revaluationLine', 'revalued', 'money', 'Worth on the day'),
  field('revaluationLine', 'adjustment', 'money', 'Adjustment', { description: 'Debit to the account when above zero, credit when below' }),

  define(`model:${rvLine}`, 'model', {
    name: 'Revaluation line',
    description:
      'The open amount at the rate on the revaluation date, and the adjustment to the account: for invoices and accounts, worth less carried; for bills (owed), carried less worth.',
    object: rvLine,
    purpose: 'calculation',
    on: 'save',
    settings: BASE,
    rates: { marketRate: { amount: ['open'], date: 'revaluation.date' } },
    elements: [
      { id: 'kind', kind: 'input', name: 'kind', type: 'text' },
      { id: 'open', kind: 'input', name: 'open', type: 'money' },
      { id: 'carrying', kind: 'input', name: 'carrying', type: 'money' },
      { id: 'marketRate', kind: 'input', name: 'marketRate', type: 'number' },
      baseCurrency(),
      {
        id: 'closingRate',
        kind: 'value',
        name: 'closingRate',
        formula: 'IF(ISBLANK(open), NULL, IF(CURRENCY(open) = baseCurrency, 1, marketRate))',
      },
      {
        id: 'revalued',
        kind: 'value',
        name: 'revalued',
        formula: 'IF(ISBLANK(open) OR ISBLANK(closingRate), NULL, MONEY(ROUND(AMOUNT(open) * closingRate, 0.01, "half-up"), baseCurrency))',
      },
      {
        id: 'adjustment',
        kind: 'value',
        name: 'adjustment',
        formula: 'IF(ISBLANK(revalued) OR ISBLANK(carrying), NULL, IF(kind = "payable", carrying - revalued, revalued - carrying))',
      },
      {
        id: 'rateKnown',
        kind: 'check',
        name: 'rateKnown',
        formula: 'ISBLANK(open) OR NOT ISBLANK(closingRate)',
        message: 'There is no exchange rate for this currency on the revaluation date: add it in Settings > Exchange rates',
      },
      {
        id: 'ex.receivable',
        kind: 'example',
        name: 'A $100 invoice posted at 129.5 is worth 13,100 at 131: a gain of 150',
        asOf: '2026-12-31',
        input: {
          kind: 'receivable',
          open: { amount: '100', currency: 'USD' },
          carrying: { amount: '12950', currency: 'KES' },
          marketRate: '131',
          baseCurrency: 'KES',
        },
        expect: {
          closingRate: '131',
          revalued: { amount: '13100.00', currency: 'KES' },
          adjustment: { amount: '150.00', currency: 'KES' },
        },
      },
      {
        id: 'ex.payable',
        kind: 'example',
        name: 'A €50 bill posted at 140 costs 7,250 at 145: a loss of 250, credited to payables',
        asOf: '2026-12-31',
        input: {
          kind: 'payable',
          open: { amount: '50', currency: 'EUR' },
          carrying: { amount: '7000', currency: 'KES' },
          marketRate: '145',
          baseCurrency: 'KES',
        },
        expect: {
          closingRate: '145',
          revalued: { amount: '7250.00', currency: 'KES' },
          adjustment: { amount: '-250.00', currency: 'KES' },
        },
      },
    ],
  }),

  define(`flow:${rv}`, 'flow', {
    object: rv,
    field: 'status',
    name: 'Revaluation',
    description: 'Revalue posts the entry and its reversal on the next day; a posted revaluation does not change.',
    initial: 'draft',
    states: {
      draft: {
        label: 'Draft',
        on: { post: { target: 'posted', label: 'Mark posted', guard: `model:${NS}.revaluationPosted`, roles: ACCOUNTANTS } },
      },
      posted: { label: 'Posted', lock: true, type: 'final' },
    },
  }),
  define(`model:${NS}.revaluationPosted`, 'model', {
    name: 'Posted by its entry',
    object: rv,
    purpose: 'validation',
    on: 'manual',
    elements: [
      { id: 'entry', kind: 'input', name: 'entry', type: { record: { status: 'text' } } },
      {
        id: 'posted',
        kind: 'check',
        name: 'posted',
        formula: 'NOT ISBLANK(entry) AND (entry.status = "posted" OR entry.status = "reversed")',
        message: 'Use Revalue: it posts the entry first',
      },
    ],
  }),

  define(`workflow:${rv}.run`, 'workflow', {
    name: 'Revalue',
    description:
      'Values open invoices, bills and accounts held in other currencies at the rate on the revaluation date, posts the unrealised gain or loss, and posts its reversal on the next day.',
    trigger: { type: 'manual', object: rv },
    steps: [
      onlyWhen(
        'revaluable',
        'record.status = "draft"',
        [
          { id: 'journal', type: 'recordFind', object: `${NS}.journal`, filter: [{ field: 'kind', op: 'eq', value: 'general' }], limit: 1 },
          {
            id: 'unrealised',
            type: 'recordFind',
            object: `${NS}.account`,
            filter: [
              { field: 'role', op: 'eq', value: 'unrealisedExchange' },
              { field: 'archived', op: 'neq', value: true },
            ],
            limit: 1,
          },
          {
            id: 'receivable',
            type: 'recordFind',
            object: `${NS}.account`,
            filter: [{ field: 'role', op: 'eq', value: 'receivable' }],
            limit: 1,
          },
          { id: 'payable', type: 'recordFind', object: `${NS}.account`, filter: [{ field: 'role', op: 'eq', value: 'payable' }], limit: 1 },
          {
            id: 'ready',
            type: 'branch',
            branches: [
              { when: 'COUNT(journal) = 0', steps: [{ id: 'noJournal', type: 'fail', message: 'Add a general journal first' }] },
              {
                when: 'COUNT(unrealised) = 0',
                steps: [{ id: 'noAccount', type: 'fail', message: 'Give an account the unrealised exchange gains and losses role first' }],
              },
            ],
          },
          // What a failed run left: draft entries and lines from before.
          ...clearDrafts('stale', 'revaluation'),
          {
            id: 'oldLines',
            type: 'recordFind',
            object: rvLine,
            filter: [{ field: 'revaluation', op: 'eq', value: f('record.id') }],
            limit: MAX,
          },
          {
            id: 'oldEach',
            type: 'iterator',
            over: f('oldLines'),
            steps: [
              {
                id: 'oldDelete',
                type: 'command',
                command: 'records.delete',
                input: { object: rvLine, id: f('item.id'), version: f('item.version') },
              },
            ],
          },
          ...documents('invoice', 'issued', 'receivable'),
          ...documents('bill', 'approved', 'payable'),
          // Accounts held in another currency: what their lines add up to, in that currency and as carried.
          {
            id: 'held',
            type: 'recordGroups',
            object: `${NS}.line`,
            groupBy: [{ field: 'account', as: 'account' }],
            sums: ['debitAmount', 'creditAmount', 'debit', 'credit'],
            filter: [
              { field: 'account.currency', op: 'isNull', value: false },
              // Earlier revaluations are reversed the next day and adjust only the company currency.
              { field: 'entry.revaluation', op: 'isNull' },
              { field: 'entry.status', op: 'in', value: ['posted', 'reversed'] },
              { field: 'entry.date', op: 'lte', value: f('record.date') },
            ],
            limit: MAX,
          },
          {
            id: 'heldLines',
            type: 'iterator',
            over: f('held'),
            steps: [
              {
                id: 'heldLine',
                type: 'recordCreate',
                object: rvLine,
                values: {
                  revaluation: f('record.id'),
                  kind: 'account',
                  account: f('item.account'),
                  description: 'Balance held in another currency',
                  open: f(
                    'MONEY(IF(ISBLANK(item.debitAmount), 0, AMOUNT(item.debitAmount)) - IF(ISBLANK(item.creditAmount), 0, AMOUNT(item.creditAmount)), CURRENCY(COALESCE(item.debitAmount, item.creditAmount)))',
                  ),
                  carrying: f(
                    'MONEY(IF(ISBLANK(item.debit), 0, AMOUNT(item.debit)) - IF(ISBLANK(item.credit), 0, AMOUNT(item.credit)), CURRENCY(COALESCE(item.debit, item.credit)))',
                  ),
                },
              },
            ],
          },
          {
            id: 'lines',
            type: 'recordFind',
            object: rvLine,
            filter: [{ field: 'revaluation', op: 'eq', value: f('record.id') }],
            limit: MAX,
          },
          {
            id: 'anything',
            type: 'branch',
            branches: [
              {
                when: 'COUNT(FILTER(lines, l => NOT ISBLANK(l.adjustment) AND AMOUNT(l.adjustment) <> 0)) = 0',
                steps: [
                  {
                    id: 'nothing',
                    type: 'fail',
                    message: 'Nothing to revalue: no balance in another currency is open on this date, or the rates have not moved',
                  },
                ],
              },
            ],
          },
          {
            id: 'entry',
            type: 'recordCreate',
            object: `${NS}.entry`,
            values: {
              date: f('record.date'),
              journal: f('FIRST(journal).id'),
              reference: f('"Revaluation " & record.name'),
              memo: 'Unrealised exchange gains and losses',
              revaluation: f('record.id'),
            },
          },
          {
            id: 'adjust',
            type: 'iterator',
            over: f('FILTER(lines, l => NOT ISBLANK(l.adjustment) AND AMOUNT(l.adjustment) <> 0)'),
            steps: [
              {
                id: 'adjustLine',
                type: 'recordCreate',
                object: `${NS}.line`,
                values: {
                  entry: f('entry.id'),
                  account: f('item.account'),
                  description: f('item.description'),
                  ...sides('item.adjustment'),
                },
              },
            ],
          },
          // What the adjustments leave unbalanced is the unrealised gain (credit) or loss (debit).
          { id: 'drafted', type: 'recordFind', object: `${NS}.entry`, filter: [{ field: 'id', op: 'eq', value: f('entry.id') }], limit: 1 },
          {
            id: 'result',
            type: 'branch',
            branches: [
              {
                when: 'NOT ISBLANK(FIRST(drafted).difference) AND AMOUNT(FIRST(drafted).difference) <> 0',
                steps: [
                  {
                    id: 'resultLine',
                    type: 'recordCreate',
                    object: `${NS}.line`,
                    values: {
                      entry: f('entry.id'),
                      account: f('FIRST(unrealised).id'),
                      description: f('IF(AMOUNT(FIRST(drafted).difference) > 0, "Unrealised exchange gain", "Unrealised exchange loss")'),
                      ...sides('MONEY(0 - AMOUNT(FIRST(drafted).difference), CURRENCY(FIRST(drafted).difference))'),
                    },
                  },
                ],
              },
            ],
          },
          { id: 'postEntry', type: 'recordTransition', object: `${NS}.entry`, record: f('entry.id'), event: 'post' },
          // The reversal on the next day: the mirror of every line.
          {
            id: 'mirror',
            type: 'recordCreate',
            object: `${NS}.entry`,
            values: {
              date: f('ADDDAYS(record.date, 1)'),
              journal: f('FIRST(journal).id'),
              reference: f('"Reversal of revaluation " & record.name'),
              memo: 'Unrealised exchange gains and losses reversed',
              reversalOf: f('entry.id'),
              revaluation: f('record.id'),
            },
          },
          {
            id: 'posted',
            type: 'recordFind',
            object: `${NS}.line`,
            filter: [{ field: 'entry', op: 'eq', value: f('entry.id') }],
            limit: MAX,
          },
          {
            id: 'swap',
            type: 'iterator',
            over: f('posted'),
            steps: [
              {
                id: 'swapLine',
                type: 'recordCreate',
                object: `${NS}.line`,
                values: {
                  entry: f('mirror.id'),
                  account: f('item.account'),
                  description: f('item.description'),
                  debitAmount: f('item.creditAmount'),
                  creditAmount: f('item.debitAmount'),
                },
              },
            ],
          },
          { id: 'postMirror', type: 'recordTransition', object: `${NS}.entry`, record: f('mirror.id'), event: 'post' },
          { id: 'markReversed', type: 'recordTransition', object: `${NS}.entry`, record: f('entry.id'), event: 'reverse' },
          {
            id: 'link',
            type: 'recordUpdate',
            object: rv,
            record: f('record.id'),
            values: { entry: f('entry.id'), reversalEntry: f('mirror.id') },
          },
          { id: 'markPosted', type: 'recordTransition', object: rv, record: f('record.id'), event: 'post' },
        ],
        { object: rv, event: 'post' },
      ),
    ],
  }),

  define(`layout:${rv}`, 'layout', {
    name: 'Revaluation',
    template: 'standard',
    elements: [
      { id: 'stage', kind: 'section', stage: true, label: 'Status' },
      { id: 'details', kind: 'section', label: 'Revaluation' },
      { id: 'name', kind: 'field', parent: 'details', field: 'name' },
      { id: 'date', kind: 'field', parent: 'details', field: 'date' },
      { id: 'entry', kind: 'field', parent: 'details', field: 'entry' },
      { id: 'reversalEntry', kind: 'field', parent: 'details', field: 'reversalEntry' },
      { id: 'notesSection', kind: 'section', label: 'Notes' },
      { id: 'notes', kind: 'field', parent: 'notesSection', field: 'notes' },
      { id: 'postMove', kind: 'action', action: 'transition', ref: 'post', hidden: true },
      { id: 'revalue', kind: 'action', action: 'workflow', ref: `workflow:${rv}.run`, label: 'Revalue', showWhen: { stages: ['draft'] } },
      { id: 'linesTab', kind: 'tab', label: 'Balances' },
      {
        id: 'lines',
        kind: 'block',
        parent: 'linesTab',
        block: 'related',
        object: rvLine,
        via: 'revaluation',
        add: false,
        columns: ['description', 'account', 'open', 'carrying', 'closingRate', 'revalued', 'adjustment'],
      },
      { id: 'entriesTab', kind: 'tab', label: 'Entries' },
      {
        id: 'entries',
        kind: 'block',
        parent: 'entriesTab',
        block: 'related',
        object: `${NS}.entry`,
        via: 'revaluation',
        add: false,
        columns: ['number', 'date', 'reference', 'totalDebit', 'status'],
      },
      { id: 'historyTab', kind: 'tab', label: 'History' },
      { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
    ],
  }),

  // The entry knows the revaluation that made it; accounts can be held in another currency.
  field('entry', 'revaluation', 'relation', 'Revaluation', { target: rv }),
  field('account', 'currency', 'text', 'Held in', {
    maxLength: 3,
    description: 'A currency code for a bank or cash account in another currency; its balance is revalued',
  }),
];
