import { ACCOUNTANTS, define, f, field, NS, object, onlyWhen, options, type Entry, type Props } from '../shared/build';

/**
 * Bank reconciliation (spec section 5, phase C): statements imported from the bank's CSV, each line
 * matched to one posted line on the bank account, or posted as a new entry (charges, interest).
 * A statement is reconciled when its arithmetic holds and every line is accounted for.
 */

const st = `${NS}.statement`;
const sl = `${NS}.statementLine`;

export const bank: Entry[] = [
  object('statement', 'Bank statement', 'Bank statements', { titleField: 'name', icon: 'bank', layout: `layout:${st}` }),
  field('statement', 'name', 'text', 'Name', { required: true }),
  field('statement', 'account', 'relation', 'Bank account', { target: `${NS}.account`, required: true }),
  field('statement', 'start', 'date', 'From', { required: true }),
  field('statement', 'end', 'date', 'To', { required: true }),
  field('statement', 'opening', 'money', 'Opening balance', { required: true }),
  field('statement', 'closing', 'money', 'Closing balance', { required: true }),
  field('statement', 'linesTotal', 'money', 'Money in less money out'),
  field('statement', 'expectedClosing', 'money', 'Closing by the lines'),
  field('statement', 'difference', 'money', 'Difference'),
  field('statement', 'unmatched', 'integer', 'Lines to match'),
  field('statement', 'lineCount', 'integer', 'Lines'),
  field('statement', 'status', 'status', 'Status', options(['draft', 'Open', 'amber'], ['reconciled', 'Reconciled', 'green'])),
  define(`flow:${st}`, 'flow', {
    object: st,
    field: 'status',
    name: 'Bank statement',
    initial: 'draft',
    states: {
      draft: {
        label: 'Open',
        on: { reconcile: { target: 'reconciled', label: 'Mark reconciled', guard: `model:${NS}.statementReconciled`, roles: ACCOUNTANTS } },
      },
      reconciled: { label: 'Reconciled', lock: true, on: { reopen: { target: 'draft', label: 'Reopen', roles: ['owner', 'admin'] } } },
    },
  }),
  define(`model:${NS}.statementTotals`, 'model', {
    name: 'Statement totals',
    description: 'The closing balance the lines give, and how far it is from the bank’s.',
    object: st,
    purpose: 'calculation',
    on: 'save',
    aggregates: {
      sum: { measure: 'sum', object: sl, field: 'amount', where: [{ field: 'statement', op: 'eq', this: 'id' }] },
      lines: { measure: 'count', object: sl, where: [{ field: 'statement', op: 'eq', this: 'id' }] },
      open: {
        measure: 'count',
        object: sl,
        where: [
          { field: 'statement', op: 'eq', this: 'id' },
          { field: 'matchedLine', op: 'isNull', value: true },
        ],
      },
    },
    elements: [
      { id: 'opening', kind: 'input', name: 'opening', type: 'money' },
      { id: 'closing', kind: 'input', name: 'closing', type: 'money' },
      { id: 'sum', kind: 'input', name: 'sum', type: 'money' },
      { id: 'lines', kind: 'input', name: 'lines', type: 'number' },
      { id: 'open', kind: 'input', name: 'open', type: 'number' },
      { id: 'linesTotal', kind: 'value', name: 'linesTotal', formula: 'sum' },
      {
        id: 'expected',
        kind: 'value',
        name: 'expectedClosing',
        formula: 'IF(ISBLANK(opening), NULL, IF(ISBLANK(sum), opening, opening + sum))',
      },
      {
        id: 'difference',
        kind: 'value',
        name: 'difference',
        formula: 'IF(ISBLANK(closing) OR ISBLANK(opening), NULL, closing - IF(ISBLANK(sum), opening, opening + sum))',
      },
      { id: 'unmatched', kind: 'value', name: 'unmatched', formula: 'open' },
      { id: 'lineCount', kind: 'value', name: 'lineCount', formula: 'lines' },
      {
        id: 'dates',
        kind: 'check',
        name: 'dates',
        formula: 'ISBLANK(start) OR ISBLANK(end) OR start <= end',
        message: 'A statement ends on or after it starts',
      },
      { id: 'start', kind: 'input', name: 'start', type: 'date' },
      { id: 'end', kind: 'input', name: 'end', type: 'date' },
    ],
  }),
  define(`model:${NS}.statementReconciled`, 'model', {
    name: 'Every line accounted for',
    object: st,
    purpose: 'validation',
    on: 'manual',
    aggregates: {
      sum: { measure: 'sum', object: sl, field: 'amount', where: [{ field: 'statement', op: 'eq', this: 'id' }] },
      lines: { measure: 'count', object: sl, where: [{ field: 'statement', op: 'eq', this: 'id' }] },
      open: {
        measure: 'count',
        object: sl,
        where: [
          { field: 'statement', op: 'eq', this: 'id' },
          { field: 'matchedLine', op: 'isNull', value: true },
        ],
      },
    },
    elements: [
      { id: 'opening', kind: 'input', name: 'opening', type: 'money' },
      { id: 'closing', kind: 'input', name: 'closing', type: 'money' },
      { id: 'sum', kind: 'input', name: 'sum', type: 'money' },
      { id: 'lines', kind: 'input', name: 'lines', type: 'number' },
      { id: 'open', kind: 'input', name: 'open', type: 'number' },
      { id: 'hasLines', kind: 'check', name: 'hasLines', formula: 'lines >= 1', message: 'The statement has no lines yet' },
      {
        id: 'adds',
        kind: 'check',
        name: 'adds',
        formula: 'NOT ISBLANK(sum) AND opening + sum = closing',
        message: 'The opening balance and the lines do not add up to the closing balance',
      },
      { id: 'matched', kind: 'check', name: 'matched', formula: 'open = 0', message: 'Some lines are not matched to the ledger yet' },
    ],
  }),

  object('statementLine', 'Statement line', 'Statement lines', { titleField: 'description', hidden: true }),
  field('statementLine', 'statement', 'relation', 'Statement', { target: st, parent: true, required: true }),
  field('statementLine', 'date', 'date', 'Date', { required: true }),
  field('statementLine', 'description', 'text', 'Description', { required: true }),
  field('statementLine', 'reference', 'text', 'Reference'),
  field('statementLine', 'amount', 'money', 'Amount', { required: true, description: 'Money in is positive, money out negative' }),
  // One ledger line per statement line, and the other way round (both unique).
  field('statementLine', 'matchedLine', 'relation', 'Matched ledger line', { target: `${NS}.line`, unique: true }),
  field('statementLine', 'account', 'relation', 'Post to account', {
    target: `${NS}.account`,
    description: 'For a line not in the ledger yet (a bank charge): the account Post line books it against',
  }),
  define(`model:${NS}.statementLineRules`, 'model', {
    name: 'Statement line rules',
    description: 'A matched ledger line is posted, on the statement’s bank account, for the same amount on the same side.',
    object: sl,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'amount', kind: 'input', name: 'amount', type: 'money' },
      { id: 'statement', kind: 'input', name: 'statement', type: { record: { account: 'text' } } },
      {
        id: 'matchedLine',
        kind: 'input',
        name: 'matchedLine',
        type: { record: { account: 'text', debit: 'money', credit: 'money', entry: { record: { status: 'text' } } } },
      },
      {
        id: 'nonZero',
        kind: 'check',
        name: 'nonZero',
        formula: 'ISBLANK(amount) OR AMOUNT(amount) <> 0',
        message: 'A statement line has an amount',
      },
      {
        id: 'sameAccount',
        kind: 'check',
        name: 'sameAccount',
        formula: 'IF(ISBLANK(matchedLine) OR ISBLANK(statement), TRUE, matchedLine.account = statement.account)',
        message: 'Match a line on the statement’s bank account',
      },
      {
        id: 'sameAmount',
        kind: 'check',
        name: 'sameAmount',
        formula:
          'IF(ISBLANK(matchedLine) OR ISBLANK(amount), TRUE, IF(AMOUNT(amount) > 0, NOT ISBLANK(matchedLine.debit) AND matchedLine.debit = amount, NOT ISBLANK(matchedLine.credit) AND matchedLine.credit = MONEY(0 - AMOUNT(amount), CURRENCY(amount))))',
        message: 'The ledger line is for another amount, or on the other side',
      },
      {
        id: 'posted',
        kind: 'check',
        name: 'posted',
        formula:
          'IF(ISBLANK(matchedLine), TRUE, IF(ISBLANK(matchedLine.entry), FALSE, matchedLine.entry.status = "posted" OR matchedLine.entry.status = "reversed"))',
        message: 'Match a posted ledger line',
      },
    ],
  }),
  // Seen from the ledger: which statement line cleared it. Stays editable on a posted entry.
  field('line', 'statementLine', 'relation', 'Cleared by', { target: sl, unique: true, editableWhenLocked: true }),

  define(`workflow:${st}.match`, 'workflow', {
    name: 'Match by amount',
    description:
      'For each line not matched yet, finds a posted ledger line on the bank account for the same amount that no statement line has cleared, and matches them.',
    trigger: { type: 'manual', object: st },
    steps: [
      onlyWhen(
        'whileOpen',
        'record.status = "draft"',
        [
          {
            id: 'open',
            type: 'recordFind',
            object: sl,
            filter: [
              { field: 'statement', op: 'eq', value: f('record.id') },
              { field: 'matchedLine', op: 'isNull', value: true },
            ],
            limit: 100,
          },
          { id: 'each', type: 'iterator', over: f('open'), steps: [matchSide('in', 'debit', '>'), matchSide('out', 'credit', '<')] },
        ],
        { object: st, event: 'reconcile' },
      ),
    ],
  }),
  define(`workflow:${sl}.post`, 'workflow', {
    name: 'Post line',
    description: 'Books a statement line that is not in the ledger yet (a charge, interest) against its account, and matches it.',
    trigger: { type: 'manual', object: sl },
    steps: [
      { id: 'statement', type: 'recordFind', object: st, filter: [{ field: 'id', op: 'eq', value: f('record.statement') }], limit: 1 },
      { id: 'journal', type: 'recordFind', object: `${NS}.journal`, filter: [{ field: 'kind', op: 'eq', value: 'bank' }], limit: 1 },
      {
        id: 'ready',
        type: 'branch',
        branches: [
          {
            when: 'ISBLANK(record.matchedLine) AND NOT ISBLANK(record.account) AND FIRST(statement).status = "draft"',
            steps: [
              {
                id: 'entry',
                type: 'recordCreate',
                object: `${NS}.entry`,
                values: {
                  date: f('record.date'),
                  journal: f('FIRST(journal).id'),
                  reference: f('record.reference'),
                  memo: f('record.description'),
                },
              },
              {
                id: 'bankSide',
                type: 'recordCreate',
                object: `${NS}.line`,
                values: {
                  entry: f('entry.id'),
                  account: f('FIRST(statement).account'),
                  description: f('record.description'),
                  debitAmount: f('IF(AMOUNT(record.amount) > 0, record.amount, NULL)'),
                  creditAmount: f('IF(AMOUNT(record.amount) < 0, MONEY(0 - AMOUNT(record.amount), CURRENCY(record.amount)), NULL)'),
                },
              },
              {
                id: 'otherSide',
                type: 'recordCreate',
                object: `${NS}.line`,
                values: {
                  entry: f('entry.id'),
                  account: f('record.account'),
                  description: f('record.description'),
                  debitAmount: f('IF(AMOUNT(record.amount) < 0, MONEY(0 - AMOUNT(record.amount), CURRENCY(record.amount)), NULL)'),
                  creditAmount: f('IF(AMOUNT(record.amount) > 0, record.amount, NULL)'),
                },
              },
              { id: 'postEntry', type: 'recordTransition', object: `${NS}.entry`, record: f('entry.id'), event: 'post' },
              {
                id: 'clear',
                type: 'recordUpdate',
                object: `${NS}.line`,
                record: f('bankSide.id'),
                values: { statementLine: f('record.id') },
              },
              { id: 'match', type: 'recordUpdate', object: sl, record: f('record.id'), values: { matchedLine: f('bankSide.id') } },
            ],
          },
        ],
        otherwise: [
          {
            id: 'refused',
            type: 'fail',
            message: 'Post line needs a line that is not matched yet, an account to post it to, and an open statement',
          },
        ],
      },
    ],
  }),
  define(`layout:${st}`, 'layout', {
    name: 'Bank statement',
    template: 'standard',
    elements: [
      { id: 'stage', kind: 'section', stage: true, label: 'Status' },
      { id: 'details', kind: 'section', label: 'Statement' },
      { id: 'account', kind: 'field', parent: 'details', field: 'account' },
      { id: 'start', kind: 'field', parent: 'details', field: 'start' },
      { id: 'end', kind: 'field', parent: 'details', field: 'end' },
      { id: 'opening', kind: 'field', parent: 'details', field: 'opening' },
      { id: 'closing', kind: 'field', parent: 'details', field: 'closing' },
      { id: 'check', kind: 'section', label: 'Reconciliation' },
      { id: 'expectedClosing', kind: 'field', parent: 'check', field: 'expectedClosing' },
      { id: 'difference', kind: 'field', parent: 'check', field: 'difference' },
      { id: 'unmatched', kind: 'field', parent: 'check', field: 'unmatched' },
      { id: 'reconcileMove', kind: 'action', action: 'transition', ref: 'reconcile', label: 'Mark reconciled' },
      {
        id: 'matchRun',
        kind: 'action',
        action: 'workflow',
        ref: `workflow:${st}.match`,
        label: 'Match by amount',
        showWhen: { stages: ['draft'] },
      },
      { id: 'linesTab', kind: 'tab', label: 'Lines' },
      {
        id: 'figures',
        kind: 'block',
        parent: 'linesTab',
        block: 'highlights',
        figures: [
          { id: 'difference', field: 'difference' },
          { id: 'unmatched', field: 'unmatched' },
          { id: 'closing', field: 'closing' },
        ],
      },
      {
        id: 'lines',
        kind: 'block',
        parent: 'linesTab',
        block: 'lines',
        columns: ['date', 'description', 'reference', 'amount', 'matchedLine', 'account'],
        totals: ['linesTotal'],
      },
      { id: 'historyTab', kind: 'tab', label: 'History' },
      { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
    ],
  }),
];

/** Inside "Match by amount": a line's money in (out) is matched to a ledger debit (credit) of the same amount. */
function matchSide(id: string, side: 'debit' | 'credit', sign: '>' | '<'): Props {
  const amount = sign === '>' ? 'AMOUNT(item.amount)' : '0 - AMOUNT(item.amount)';
  return {
    id: `${id}Side`,
    type: 'branch',
    branches: [
      {
        when: `AMOUNT(item.amount) ${sign} 0`,
        steps: [
          {
            id: `${id}Find`,
            type: 'recordFind',
            object: `${NS}.line`,
            filter: [
              { field: 'account', op: 'eq', value: f('record.account') },
              { field: side, op: 'eq', value: f(amount) },
              { field: 'statementLine', op: 'isNull', value: true },
            ],
            limit: 1,
          },
          {
            id: `${id}Found`,
            type: 'branch',
            branches: [
              {
                when: `COUNT(${id}Find) > 0`,
                steps: [
                  {
                    id: `${id}Clear`,
                    type: 'recordUpdate',
                    object: `${NS}.line`,
                    record: f(`FIRST(${id}Find).id`),
                    values: { statementLine: f('item.id') },
                  },
                  {
                    id: `${id}Match`,
                    type: 'recordUpdate',
                    object: sl,
                    record: f('item.id'),
                    values: { matchedLine: f(`FIRST(${id}Find).id`) },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}
