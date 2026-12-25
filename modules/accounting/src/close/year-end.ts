import { ACCOUNTANTS, define, f, field, NS, object, onlyWhen, options, clearDrafts, type Entry, type Props } from '../shared/build';

/**
 * Year-end close (spec section 5, phase D). One closing entry on the year's last day brings every
 * income and expense account to zero against retained earnings, then the year is closed: postings
 * dated in it are refused. Reopening posts the closing entry's mirror on the same date. Closing
 * entries and mirrors carry their year (`entry.yearEnd`), so the profit and loss leaves them out
 * while the balance sheet and trial balance include them.
 */

const ye = `${NS}.yearEnd`;

/** A balance from grouped totals: debits less credits, as a plain number. */
const net = (x: string): string => `(IF(ISBLANK(${x}.debit), 0, AMOUNT(${x}.debit)) - IF(ISBLANK(${x}.credit), 0, AMOUNT(${x}.credit)))`;
/** The accounts that still have a balance. */
const open = `FILTER(balances, b => ${net('b')} <> 0)`;
/** Debits less credits over every income and expense account: above zero is a loss. */
const total = `SUM(balances, b => ${net('b')})`;
/** The company currency the base amounts are in. */
const base = 'CURRENCY(COALESCE(FIRST(balances).debit, FIRST(balances).credit))';

/** One side of a line from a signed number: debit when above zero, credit when below. */
const side = (amount: string, currency: string): { debitAmount: Props; creditAmount: Props } => ({
  debitAmount: f(`IF(${amount} > 0, MONEY(${amount}, ${currency}), NULL)`),
  creditAmount: f(`IF(${amount} < 0, MONEY(0 - ${amount}, ${currency}), NULL)`),
});

export const close: Entry[] = [
  object('yearEnd', 'Year-end close', 'Year-end closes', { titleField: 'name', icon: 'calendar-check', layout: `layout:${ye}` }),
  field('yearEnd', 'name', 'text', 'Year', { required: true }),
  field('yearEnd', 'start', 'date', 'First day', { required: true }),
  field('yearEnd', 'end', 'date', 'Last day', { required: true }),
  field('yearEnd', 'closingEntry', 'relation', 'Closing entry', { target: `${NS}.entry` }),
  field('yearEnd', 'notes', 'longText', 'Notes', { editableWhenLocked: true }),
  field(
    'yearEnd',
    'status',
    'status',
    'Status',
    options(['open', 'Open', 'amber'], ['closing', 'Closing', 'blue'], ['closed', 'Closed', 'green']),
  ),
  define(`flow:${ye}`, 'flow', {
    object: ye,
    field: 'status',
    name: 'Year-end close',
    description: 'Close the year posts the closing entry, then closes the year; a closed year takes no postings.',
    initial: 'open',
    states: {
      open: {
        label: 'Open',
        on: { start: { target: 'closing', label: 'Start closing', roles: ACCOUNTANTS } },
      },
      // Close the year moves here first, so only accountants get as far as writing an entry.
      closing: {
        label: 'Closing',
        on: {
          close: { target: 'closed', label: 'Mark closed', guard: `model:${NS}.yearEndClosing`, roles: ACCOUNTANTS },
          cancel: { target: 'open', label: 'Cancel closing', roles: ACCOUNTANTS },
        },
      },
      closed: {
        label: 'Closed',
        lock: true,
        on: { reopen: { target: 'open', label: 'Mark open', roles: ['owner', 'admin'] } },
      },
    },
  }),
  define(`model:${NS}.yearEndRules`, 'model', {
    name: 'Year-end close rules',
    object: ye,
    purpose: 'validation',
    on: 'save',
    aggregates: {
      overlapping: {
        measure: 'count',
        object: ye,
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
        message: 'A year ends on or after its first day',
      },
      {
        id: 'length',
        kind: 'check',
        name: 'length',
        formula: 'ISBLANK(start) OR ISBLANK(end) OR DAYS(start, end) <= 371',
        message: 'A year to close is at most 53 weeks long',
      },
      { id: 'alone', kind: 'check', name: 'alone', formula: 'overlapping = 0', message: 'Years cannot overlap' },
    ],
  }),
  define(`model:${NS}.yearEndClosing`, 'model', {
    name: 'Closed by its closing entry',
    object: ye,
    purpose: 'validation',
    on: 'manual',
    elements: [
      { id: 'closingEntry', kind: 'input', name: 'closingEntry', type: { record: { status: 'text' } } },
      {
        id: 'posted',
        kind: 'check',
        name: 'posted',
        formula: 'NOT ISBLANK(closingEntry) AND closingEntry.status = "posted"',
        message: 'Use Close the year: it posts the closing entry first',
      },
    ],
  }),

  define(`workflow:${ye}.close`, 'workflow', {
    name: 'Close the year',
    description:
      'Posts one entry on the last day that brings every income and expense account to zero against retained earnings, then closes the year.',
    trigger: { type: 'manual', object: ye },
    steps: [
      onlyWhen(
        'closable',
        'record.status = "open" OR record.status = "closing"',
        [
          {
            id: 'drafts',
            type: 'recordFind',
            object: `${NS}.entry`,
            filter: [
              { field: 'status', op: 'eq', value: 'draft' },
              { field: 'date', op: 'gte', value: f('record.start') },
              { field: 'date', op: 'lte', value: f('record.end') },
              // A draft closing entry a failed run left is cleared below, not in the way.
              { field: 'yearEnd', op: 'isNull' },
            ],
            limit: 1,
          },
          {
            id: 'retained',
            type: 'recordFind',
            object: `${NS}.account`,
            filter: [
              { field: 'role', op: 'eq', value: 'retainedEarnings' },
              { field: 'archived', op: 'neq', value: true },
            ],
            limit: 1,
          },
          { id: 'journal', type: 'recordFind', object: `${NS}.journal`, filter: [{ field: 'kind', op: 'eq', value: 'general' }], limit: 1 },
          {
            id: 'balances',
            type: 'recordGroups',
            object: `${NS}.line`,
            groupBy: [{ field: 'account', as: 'account' }],
            sums: ['debit', 'credit'],
            filter: [
              { field: 'entry.status', op: 'in', value: ['posted', 'reversed'] },
              { field: 'entry.date', op: 'gte', value: f('record.start') },
              { field: 'entry.date', op: 'lte', value: f('record.end') },
              { field: 'account.type', op: 'in', value: ['income', 'expense'] },
            ],
            limit: 100,
          },
          {
            id: 'ready',
            type: 'branch',
            branches: [
              {
                when: 'COUNT(drafts) > 0',
                steps: [{ id: 'hasDrafts', type: 'fail', message: 'Post or delete the draft entries dated in this year first' }],
              },
              {
                when: 'COUNT(retained) = 0',
                steps: [{ id: 'noRetained', type: 'fail', message: 'Give an account the retained earnings role first' }],
              },
              {
                when: 'COUNT(journal) = 0',
                steps: [{ id: 'noJournal', type: 'fail', message: 'Add a general journal first' }],
              },
              {
                when: `COUNT(${open}) = 0`,
                steps: [{ id: 'nothing', type: 'fail', message: 'Nothing to close: no income or expense has a balance in this year' }],
              },
            ],
          },
          {
            id: 'starting',
            type: 'branch',
            branches: [
              {
                when: 'record.status = "open"',
                steps: [{ id: 'markClosing', type: 'recordTransition', object: ye, record: f('record.id'), event: 'start' }],
              },
            ],
          },
          ...clearDrafts('stale', 'yearEnd'),
          {
            id: 'entry',
            type: 'recordCreate',
            object: `${NS}.entry`,
            values: {
              date: f('record.end'),
              journal: f('FIRST(journal).id'),
              reference: f('"Year-end close " & record.name'),
              memo: 'Income and expenses closed into retained earnings',
              yearEnd: f('record.id'),
            },
          },
          {
            id: 'accounts',
            type: 'iterator',
            over: f(open),
            steps: [
              {
                id: 'account',
                type: 'recordCreate',
                object: `${NS}.line`,
                values: {
                  entry: f('entry.id'),
                  account: f('item.account'),
                  description: f('"Year-end close " & record.name'),
                  // The opposite side of the balance brings the account to zero.
                  ...side(`(0 - ${net('item')})`, base),
                },
              },
            ],
          },
          {
            id: 'result',
            type: 'branch',
            branches: [
              {
                when: `${total} <> 0`,
                steps: [
                  {
                    id: 'earnings',
                    type: 'recordCreate',
                    object: `${NS}.line`,
                    values: {
                      entry: f('entry.id'),
                      account: f('FIRST(retained).id'),
                      description: f(`IF(${total} < 0, "Profit for ", "Loss for ") & record.name`),
                      // A loss (debits above credits) is a debit to retained earnings.
                      ...side(total, base),
                    },
                  },
                ],
              },
            ],
          },
          { id: 'postEntry', type: 'recordTransition', object: `${NS}.entry`, record: f('entry.id'), event: 'post' },
          { id: 'link', type: 'recordUpdate', object: ye, record: f('record.id'), values: { closingEntry: f('entry.id') } },
          { id: 'markClosed', type: 'recordTransition', object: ye, record: f('record.id'), event: 'close' },
        ],
        { object: ye, event: 'close' },
      ),
    ],
  }),

  define(`workflow:${ye}.reopen`, 'workflow', {
    name: 'Reopen the year',
    description: 'Reopens a closed year and posts the mirror of its closing entry on the same date, so the year can take postings again.',
    trigger: { type: 'manual', object: ye },
    steps: [
      onlyWhen(
        'reopenable',
        'record.status = "closed"',
        [
          // Only owners and admins may reopen; nothing is posted before this move succeeds.
          { id: 'markOpen', type: 'recordTransition', object: ye, record: f('record.id'), event: 'reopen' },
          {
            id: 'closing',
            type: 'recordFind',
            object: `${NS}.entry`,
            filter: [
              { field: 'id', op: 'eq', value: f('record.closingEntry') },
              { field: 'status', op: 'eq', value: 'posted' },
            ],
            limit: 1,
          },
          {
            id: 'undo',
            type: 'branch',
            branches: [
              {
                when: 'COUNT(closing) = 1',
                steps: [
                  ...clearDrafts('stale', 'yearEnd'),
                  {
                    id: 'mirror',
                    type: 'recordCreate',
                    object: `${NS}.entry`,
                    values: {
                      date: f('FIRST(closing).date'),
                      journal: f('FIRST(closing).journal'),
                      reference: f('"Reversal of " & FIRST(closing).number'),
                      memo: f('"Year " & record.name & " reopened"'),
                      reversalOf: f('FIRST(closing).id'),
                      yearEnd: f('record.id'),
                    },
                  },
                  {
                    id: 'lines',
                    type: 'recordFind',
                    object: `${NS}.line`,
                    filter: [{ field: 'entry', op: 'eq', value: f('FIRST(closing).id') }],
                    limit: 100,
                  },
                  {
                    id: 'swap',
                    type: 'iterator',
                    over: f('lines'),
                    steps: [
                      {
                        id: 'line',
                        type: 'recordCreate',
                        object: `${NS}.line`,
                        values: {
                          entry: f('mirror.id'),
                          account: f('item.account'),
                          description: f('item.description'),
                          debitAmount: f('item.creditAmount'),
                          creditAmount: f('item.debitAmount'),
                          rate: f('item.appliedRate'),
                        },
                      },
                    ],
                  },
                  { id: 'postMirror', type: 'recordTransition', object: `${NS}.entry`, record: f('mirror.id'), event: 'post' },
                  { id: 'markReversed', type: 'recordTransition', object: `${NS}.entry`, record: f('FIRST(closing).id'), event: 'reverse' },
                  { id: 'unlink', type: 'recordUpdate', object: ye, record: f('record.id'), values: { closingEntry: null } },
                ],
              },
            ],
          },
        ],
        { object: ye, event: 'reopen' },
      ),
    ],
  }),

  define(`layout:${ye}`, 'layout', {
    name: 'Year-end close',
    template: 'standard',
    elements: [
      { id: 'stage', kind: 'section', stage: true, label: 'Status' },
      { id: 'details', kind: 'section', label: 'Year' },
      { id: 'name', kind: 'field', parent: 'details', field: 'name' },
      { id: 'start', kind: 'field', parent: 'details', field: 'start' },
      { id: 'end', kind: 'field', parent: 'details', field: 'end' },
      { id: 'closingEntry', kind: 'field', parent: 'details', field: 'closingEntry' },
      { id: 'notesSection', kind: 'section', label: 'Notes' },
      { id: 'notes', kind: 'field', parent: 'notesSection', field: 'notes' },
      // The workflows make the moves, so the entry and the year always agree.
      { id: 'startMove', kind: 'action', action: 'transition', ref: 'start', hidden: true },
      { id: 'closeMove', kind: 'action', action: 'transition', ref: 'close', hidden: true },
      { id: 'cancelMove', kind: 'action', action: 'transition', ref: 'cancel', label: 'Cancel closing' },
      {
        id: 'closeYear',
        kind: 'action',
        action: 'workflow',
        ref: `workflow:${ye}.close`,
        label: 'Close the year',
        showWhen: { stages: ['open', 'closing'] },
      },
      {
        id: 'reopenYear',
        kind: 'action',
        action: 'workflow',
        ref: `workflow:${ye}.reopen`,
        label: 'Reopen the year',
        showWhen: { stages: ['closed'] },
      },
      { id: 'entriesTab', kind: 'tab', label: 'Closing entries' },
      {
        id: 'entries',
        kind: 'block',
        parent: 'entriesTab',
        block: 'related',
        object: `${NS}.entry`,
        via: 'yearEnd',
        add: false,
        columns: ['number', 'date', 'reference', 'totalDebit', 'status'],
      },
      { id: 'historyTab', kind: 'tab', label: 'History' },
      { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
    ],
  }),
];
