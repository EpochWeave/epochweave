import { ACCOUNTANTS, clearDrafts, define, type Entry, f, field, NS, object, onlyWhen, options, type Props } from '../shared/build';

const money2 = (x: string, cur: string): string => `MONEY(ROUND(${x}, 0.01, "half-up"), ${cur})`;

// ---------------------------------------------------------------------------------------------
// Invoices and bills: one shape, mirrored
// ---------------------------------------------------------------------------------------------

interface DocSpec {
  readonly key: 'invoice' | 'bill';
  readonly line: 'invoiceLine' | 'billLine';
  readonly singular: string;
  readonly plural: string;
  /** The contact field and its label. */
  readonly party: 'customer' | 'supplier';
  readonly partyLabel: string;
  readonly prefix: string;
  /** The state that posts it, its event, and the label people see. */
  readonly open: 'issued' | 'approved';
  readonly openEvent: 'issue' | 'approve';
  readonly openLabel: string;
  readonly icon: string;
  /** Income for invoices, expense for bills. */
  readonly accountLabel: string;
  readonly journalKind: 'sales' | 'purchases';
  readonly controlRole: 'receivable' | 'payable';
  /** Invoices credit income and tax and debit the receivable; bills the opposite. */
  readonly controlSide: 'debitAmount' | 'creditAmount';
  readonly lineSide: 'debitAmount' | 'creditAmount';
}

export const INVOICE: DocSpec = {
  key: 'invoice',
  line: 'invoiceLine',
  singular: 'Invoice',
  plural: 'Invoices',
  party: 'customer',
  partyLabel: 'Customer',
  prefix: 'INV',
  open: 'issued',
  openEvent: 'issue',
  openLabel: 'Issued',
  icon: 'file-text',
  accountLabel: 'Income account',
  journalKind: 'sales',
  controlRole: 'receivable',
  controlSide: 'debitAmount',
  lineSide: 'creditAmount',
};
export const BILL: DocSpec = {
  key: 'bill',
  line: 'billLine',
  singular: 'Bill',
  plural: 'Bills',
  party: 'supplier',
  partyLabel: 'Supplier',
  prefix: 'BILL',
  open: 'approved',
  openEvent: 'approve',
  openLabel: 'Approved',
  icon: 'receipt',
  accountLabel: 'Expense account',
  journalKind: 'purchases',
  controlRole: 'payable',
  controlSide: 'creditAmount',
  lineSide: 'debitAmount',
};

export function document(d: DocSpec): Entry[] {
  const obj = `${NS}.${d.key}`;
  const lineObj = `${NS}.${d.line}`;
  const ofLines = (measure: 'sum' | 'count', fieldKey?: string): Props => ({
    measure,
    object: lineObj,
    ...(fieldKey !== undefined ? { field: fieldKey } : {}),
    where: [{ field: d.key, op: 'eq', this: 'id' }],
  });
  const posted = (status: string): Props => ({
    measure: 'count',
    object: `${NS}.entry`,
    where: [
      { field: d.key, op: 'eq', this: 'id' },
      { field: 'status', op: 'eq', value: status },
    ],
  });
  return [
    object(d.key, d.singular, d.plural, { titleField: 'number', icon: d.icon, layout: `layout:${NS}.${d.key}` }),
    field(d.key, 'number', 'text', 'Number', {
      sequence: { pattern: `${d.prefix}-{YYYY}-{####}`, on: d.open, date: 'date', patternSetting: `accounting.${d.key}Numbering` },
    }),
    field(d.key, d.party, 'relation', d.partyLabel, { target: `${NS}.contact`, required: true }),
    field(d.key, 'date', 'date', 'Date', { required: true }),
    field(d.key, 'terms', 'integer', 'Terms (days)', { description: `Leave empty to use the ${d.party}’s terms` }),
    field(d.key, 'dueDate', 'date', 'Due date'),
    field(d.key, 'reference', 'text', 'Reference'),
    field(d.key, 'notes', 'longText', 'Notes', { editableWhenLocked: true }),
    field(d.key, 'subtotal', 'money', 'Subtotal'),
    field(d.key, 'tax', 'money', 'Tax'),
    // Kept in the company currency too, at the document's rate (a person can change the rate).
    field(d.key, 'total', 'money', 'Total', { convert: { date: 'date' } }),
    field(d.key, 'paid', 'money', 'Paid'),
    field(d.key, 'balance', 'money', 'Balance'),
    // The day the last payment settled it, so a revaluation can tell what was open on an earlier day.
    field(d.key, 'paidOn', 'date', 'Paid on', { editableWhenLocked: true }),
    field(d.key, 'lineCount', 'integer', 'Lines'),
    field(
      d.key,
      'status',
      'status',
      'Status',
      options(['draft', 'Draft', 'gray'], [d.open, d.openLabel, 'blue'], ['paid', 'Paid', 'green'], ['voided', 'Voided', 'red']),
    ),
    define(`flow:${obj}`, 'flow', {
      object: obj,
      field: 'status',
      name: d.singular,
      description: `Posted to the ledger when ${d.openLabel.toLowerCase()}; from then on it never changes. Void it to reverse it.`,
      initial: 'draft',
      states: {
        draft: {
          label: 'Draft',
          on: { [d.openEvent]: { target: d.open, label: d.openLabel, guard: `model:${NS}.${d.key}Open`, roles: ACCOUNTANTS } },
        },
        [d.open]: {
          label: d.openLabel,
          lock: true,
          on: {
            settle: { target: 'paid', label: 'Mark paid', guard: `model:${NS}.${d.key}Settled` },
            void: { target: 'voided', label: 'Mark voided', guard: `model:${NS}.${d.key}Void`, roles: ACCOUNTANTS },
          },
        },
        paid: { label: 'Paid', lock: true, type: 'final' },
        voided: { label: 'Voided', lock: true, type: 'final' },
      },
    }),
    define(`model:${NS}.${d.key}Totals`, 'model', {
      name: `${d.singular} totals`,
      description: 'Totals from the lines; paid from posted payments; due date from the terms.',
      object: obj,
      purpose: 'calculation',
      on: 'save',
      settings: { defaultTerms: 'accounting.defaultTerms' },
      aggregates: {
        netSum: ofLines('sum', 'net'),
        taxSum: ofLines('sum', 'tax'),
        grossSum: ofLines('sum', 'gross'),
        lines: ofLines('count'),
        paidSum: {
          measure: 'sum',
          object: `${NS}.allocation`,
          field: 'amount',
          where: [
            { field: d.key, op: 'eq', this: 'id' },
            { field: 'payment.status', op: 'eq', value: 'posted' },
          ],
        },
      },
      elements: [
        { id: 'netSum', kind: 'input', name: 'netSum', type: 'money' },
        { id: 'taxSum', kind: 'input', name: 'taxSum', type: 'money' },
        { id: 'grossSum', kind: 'input', name: 'grossSum', type: 'money' },
        { id: 'lines', kind: 'input', name: 'lines', type: 'number' },
        { id: 'paidSum', kind: 'input', name: 'paidSum', type: 'money' },
        { id: 'date', kind: 'input', name: 'date', type: 'date' },
        { id: 'terms', kind: 'input', name: 'terms', type: 'number' },
        { id: 'party', kind: 'input', name: d.party, type: { record: { termsDays: 'number' } } },
        { id: 'defaultTerms', kind: 'input', name: 'defaultTerms', type: 'number' },
        { id: 'subtotal', kind: 'value', name: 'subtotal', formula: 'netSum' },
        { id: 'tax', kind: 'value', name: 'tax', formula: 'taxSum' },
        { id: 'total', kind: 'value', name: 'total', formula: 'grossSum' },
        { id: 'paid', kind: 'value', name: 'paid', formula: 'paidSum' },
        {
          id: 'balance',
          kind: 'value',
          name: 'balance',
          formula: 'IF(ISBLANK(grossSum), NULL, IF(ISBLANK(paidSum), grossSum, grossSum - paidSum))',
        },
        { id: 'lineCount', kind: 'value', name: 'lineCount', formula: 'lines' },
        {
          id: 'dueDate',
          kind: 'value',
          name: 'dueDate',
          formula: `IF(ISBLANK(date), NULL, ADDDAYS(date, IF(NOT ISBLANK(terms), terms, IF(ISBLANK(${d.party}) OR ISBLANK(${d.party}.termsDays), IF(ISBLANK(defaultTerms), 30, defaultTerms), ${d.party}.termsDays))))`,
        },
      ],
    }),
    define(`model:${NS}.${d.key}Open`, 'model', {
      name: `Ready to be ${d.openLabel.toLowerCase()}`,
      object: obj,
      purpose: 'validation',
      on: 'manual',
      aggregates: { lines: ofLines('count'), grossSum: ofLines('sum', 'gross'), entries: posted('posted') },
      elements: [
        { id: 'lines', kind: 'input', name: 'lines', type: 'number' },
        { id: 'grossSum', kind: 'input', name: 'grossSum', type: 'money' },
        { id: 'entries', kind: 'input', name: 'entries', type: 'number' },
        { id: 'hasLines', kind: 'check', name: 'hasLines', formula: 'lines >= 1', message: `${d.singular}s need at least one line` },
        {
          id: 'positive',
          kind: 'check',
          name: 'positive',
          formula: 'NOT ISBLANK(grossSum) AND AMOUNT(grossSum) > 0',
          message: 'The total must be more than zero',
        },
        {
          id: 'posted',
          kind: 'check',
          name: 'posted',
          formula: 'entries >= 1',
          message: `Use ${d.key === 'invoice' ? 'Issue invoice' : 'Approve bill'}: it posts to the ledger first`,
        },
      ],
    }),
    define(`model:${NS}.${d.key}Settled`, 'model', {
      name: 'Nothing left to pay',
      object: obj,
      purpose: 'validation',
      on: 'manual',
      elements: [
        { id: 'balance', kind: 'input', name: 'balance', type: 'money' },
        {
          id: 'zero',
          kind: 'check',
          name: 'zero',
          formula: 'NOT ISBLANK(balance) AND AMOUNT(balance) = 0',
          message: 'Something is still to be paid',
        },
      ],
    }),
    define(`model:${NS}.${d.key}Void`, 'model', {
      name: 'Reversed and unpaid',
      object: obj,
      purpose: 'validation',
      on: 'manual',
      aggregates: { entries: posted('posted') },
      elements: [
        { id: 'paid', kind: 'input', name: 'paid', type: 'money' },
        { id: 'entries', kind: 'input', name: 'entries', type: 'number' },
        {
          id: 'unpaid',
          kind: 'check',
          name: 'unpaid',
          formula: 'ISBLANK(paid) OR AMOUNT(paid) = 0',
          message: 'Payments are allocated to it; reverse those first',
        },
        {
          id: 'reversed',
          kind: 'check',
          name: 'reversed',
          formula: 'entries = 0',
          message: `Use Void ${d.key}: it reverses its ledger entry first`,
        },
      ],
    }),

    object(d.line, `${d.singular} line`, `${d.singular} lines`, { titleField: 'description', hidden: true }),
    field(d.line, d.key, 'relation', d.singular, { target: obj, parent: true, required: true }),
    field(d.line, 'description', 'text', 'Description', { required: true }),
    field(d.line, 'account', 'relation', d.accountLabel, { target: `${NS}.account`, required: true }),
    field(d.line, 'quantity', 'decimal', 'Quantity', { scale: 4, defaultValue: 1 }),
    field(d.line, 'unitPrice', 'money', 'Unit price', { required: true }),
    field(d.line, 'taxCode', 'relation', 'Tax', { target: `${NS}.taxCode` }),
    field(d.line, 'net', 'money', 'Net'),
    field(d.line, 'tax', 'money', 'Tax amount'),
    field(d.line, 'gross', 'money', 'Gross'),
    field(d.line, 'taxAccount', 'relation', 'Tax account', { target: `${NS}.account`, hidden: true }),
    define(`model:${NS}.${d.line}`, 'model', {
      name: `${d.singular} line`,
      description: 'Net is quantity times price; tax is the net at the line’s tax rate, kept on the line. One currency per document.',
      object: lineObj,
      purpose: 'calculation',
      on: 'save',
      // The other lines of the same document (the line itself is never counted).
      aggregates: { otherLines: { measure: 'count', object: lineObj, where: [{ field: d.key, op: 'eq', this: d.key }] } },
      elements: [
        { id: 'quantity', kind: 'input', name: 'quantity', type: 'number' },
        { id: 'unitPrice', kind: 'input', name: 'unitPrice', type: 'money' },
        {
          id: 'taxCode',
          kind: 'input',
          name: 'taxCode',
          type: { record: { rate: 'number', account: 'text', active: 'bool', use: 'text' } },
        },
        { id: 'document', kind: 'input', name: d.key, type: { record: { total: 'money' } } },
        { id: 'otherLines', kind: 'input', name: 'otherLines', type: 'number' },
        {
          id: 'net',
          kind: 'value',
          name: 'net',
          formula: `IF(ISBLANK(unitPrice) OR ISBLANK(quantity), NULL, ${money2('AMOUNT(unitPrice) * quantity', 'CURRENCY(unitPrice)')})`,
        },
        {
          id: 'tax',
          kind: 'value',
          name: 'tax',
          formula: `IF(ISBLANK(net), NULL, IF(ISBLANK(taxCode), MONEY(0, CURRENCY(net)), ${money2('AMOUNT(net) * taxCode.rate', 'CURRENCY(net)')}))`,
        },
        { id: 'gross', kind: 'value', name: 'gross', formula: 'IF(ISBLANK(net), NULL, net + tax)' },
        { id: 'taxAccount', kind: 'value', name: 'taxAccount', formula: 'IF(ISBLANK(taxCode), NULL, taxCode.account)' },
        {
          id: 'qty',
          kind: 'check',
          name: 'qty',
          formula: 'ISBLANK(quantity) OR quantity > 0',
          message: 'The quantity must be more than zero',
        },
        {
          id: 'price',
          kind: 'check',
          name: 'price',
          formula: 'ISBLANK(unitPrice) OR AMOUNT(unitPrice) >= 0',
          message: 'A price cannot be negative',
        },
        {
          id: 'currency',
          kind: 'check',
          name: 'currency',
          formula: `ISBLANK(unitPrice) OR otherLines = 0 OR ISBLANK(${d.key}) OR ISBLANK(${d.key}.total) OR CURRENCY(unitPrice) = CURRENCY(${d.key}.total)`,
          message: `All lines of a ${d.key} are in one currency`,
        },
        {
          id: 'taxUse',
          kind: 'check',
          name: 'taxUse',
          formula: `IF(ISBLANK(taxCode), TRUE, taxCode.use = "${d.journalKind}" AND taxCode.active <> FALSE)`,
          message: `Use an active tax code for ${d.journalKind}`,
        },
        {
          id: 'ex',
          kind: 'example',
          name: 'Two at 1,500 with 16% tax',
          asOf: '2026-12-01',
          input: {
            quantity: '2',
            unitPrice: { amount: '1500', currency: 'KES' },
            taxCode: { rate: '0.16', account: 'a', active: true, use: d.journalKind },
          },
          expect: {
            net: { amount: '3000.00', currency: 'KES' },
            tax: { amount: '480.00', currency: 'KES' },
            gross: { amount: '3480.00', currency: 'KES' },
          },
        },
        {
          id: 'exRound',
          kind: 'example',
          name: 'Tax rounds half up to the cent',
          asOf: '2026-12-01',
          input: {
            quantity: '1',
            unitPrice: { amount: '10.03', currency: 'KES' },
            taxCode: { rate: '0.16', account: 'a', active: true, use: d.journalKind },
          },
          expect: { tax: { amount: '1.60', currency: 'KES' } },
        },
      ],
    }),
    // The posting rule: one entry in the document's journal, balanced by construction.
    define(`workflow:${obj}.open`, 'workflow', {
      name: d.key === 'invoice' ? 'Issue invoice' : 'Approve bill',
      description: `Posts the ${d.key} to the ledger, then marks it ${d.openLabel.toLowerCase()}. It gets its number then.`,
      trigger: { type: 'manual', object: obj },
      steps: [
        onlyWhen(
          'fromDraft',
          'record.status = "draft"',
          [
            ...clearDrafts('stale', d.key),
            {
              id: 'journal',
              type: 'recordFind',
              object: `${NS}.journal`,
              filter: [{ field: 'kind', op: 'eq', value: d.journalKind }],
              limit: 1,
            },
            {
              id: 'control',
              type: 'recordFind',
              object: `${NS}.account`,
              filter: [
                { field: 'role', op: 'eq', value: d.controlRole },
                { field: 'archived', op: 'neq', value: true },
              ],
              limit: 1,
            },
            {
              id: 'entry',
              type: 'recordCreate',
              object: `${NS}.entry`,
              values: {
                date: f('record.date'),
                journal: f('FIRST(journal).id'),
                reference: f('record.reference'),
                memo: d.key === 'invoice' ? 'Customer invoice' : 'Supplier bill',
                [d.key]: f('record.id'),
              },
            },
            {
              id: 'controlLine',
              type: 'recordCreate',
              object: `${NS}.line`,
              values: {
                entry: f('entry.id'),
                account: f('FIRST(control).id'),
                description: d.key === 'invoice' ? 'Amount due from the customer' : 'Amount due to the supplier',
                [d.controlSide]: f('record.total'),
                rate: f('record.totalRate'),
              },
            },
            { id: 'lines', type: 'recordFind', object: lineObj, filter: [{ field: d.key, op: 'eq', value: f('record.id') }], limit: 100 },
            {
              id: 'each',
              type: 'iterator',
              over: f('lines'),
              steps: [
                {
                  id: 'netLine',
                  type: 'recordCreate',
                  object: `${NS}.line`,
                  values: {
                    entry: f('entry.id'),
                    account: f('item.account'),
                    description: f('item.description'),
                    [d.lineSide]: f('item.net'),
                    rate: f('record.totalRate'),
                  },
                },
                {
                  id: 'taxed',
                  type: 'branch',
                  branches: [
                    {
                      when: 'NOT ISBLANK(item.taxAccount) AND NOT ISBLANK(item.tax) AND AMOUNT(item.tax) > 0',
                      steps: [
                        {
                          id: 'taxLine',
                          type: 'recordCreate',
                          object: `${NS}.line`,
                          values: {
                            entry: f('entry.id'),
                            account: f('item.taxAccount'),
                            description: f('"Tax on " & item.description'),
                            [d.lineSide]: f('item.tax'),
                            rate: f('record.totalRate'),
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            { id: 'post', type: 'recordTransition', object: `${NS}.entry`, record: f('entry.id'), event: 'post' },
            { id: 'open', type: 'recordTransition', object: obj, record: f('record.id'), event: d.openEvent },
          ],
          { object: obj, event: d.openEvent },
        ),
      ],
    }),
    define(`workflow:${obj}.void`, 'workflow', {
      name: d.key === 'invoice' ? 'Void invoice' : 'Void bill',
      description: `Reverses the ${d.key}’s ledger entry with a mirror entry dated today, then marks it voided. Only when nothing is paid on it.`,
      trigger: { type: 'manual', object: obj },
      steps: [
        onlyWhen(
          'voidable',
          `record.status = "${d.open}" AND (ISBLANK(record.paid) OR AMOUNT(record.paid) = 0)`,
          [
            {
              id: 'original',
              type: 'recordFind',
              object: `${NS}.entry`,
              filter: [
                { field: d.key, op: 'eq', value: f('record.id') },
                { field: 'status', op: 'eq', value: 'posted' },
              ],
              limit: 1,
            },
            {
              id: 'mirror',
              type: 'recordCreate',
              object: `${NS}.entry`,
              values: {
                date: f('today'),
                journal: f('FIRST(original).journal'),
                reference: f('"Void of " & record.number'),
                memo: f('FIRST(original).memo'),
                reversalOf: f('FIRST(original).id'),
              },
            },
            {
              id: 'lines',
              type: 'recordFind',
              object: `${NS}.line`,
              filter: [{ field: 'entry', op: 'eq', value: f('FIRST(original).id') }],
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
            { id: 'markReversed', type: 'recordTransition', object: `${NS}.entry`, record: f('FIRST(original).id'), event: 'reverse' },
            { id: 'void', type: 'recordTransition', object: obj, record: f('record.id'), event: 'void' },
          ],
          { object: obj, event: 'void' },
        ),
      ],
    }),
    define(`layout:${obj}`, 'layout', {
      name: d.singular,
      template: 'document',
      elements: [
        { id: 'stage', kind: 'section', stage: true, label: 'Status' },
        { id: 'details', kind: 'section', label: 'Details' },
        { id: 'party', kind: 'field', parent: 'details', field: d.party },
        { id: 'number', kind: 'field', parent: 'details', field: 'number' },
        { id: 'date', kind: 'field', parent: 'details', field: 'date' },
        { id: 'terms', kind: 'field', parent: 'details', field: 'terms' },
        { id: 'dueDate', kind: 'field', parent: 'details', field: 'dueDate' },
        { id: 'reference', kind: 'field', parent: 'details', field: 'reference' },
        { id: 'money', kind: 'section', label: 'Amounts' },
        { id: 'total', kind: 'field', parent: 'money', field: 'total' },
        { id: 'paid', kind: 'field', parent: 'money', field: 'paid' },
        { id: 'balance', kind: 'field', parent: 'money', field: 'balance' },
        // The rate the document is kept at in the company currency; changeable while it is a draft.
        { id: 'totalRate', kind: 'field', parent: 'money', field: 'totalRate' },
        { id: 'totalBase', kind: 'field', parent: 'money', field: 'totalBase' },
        { id: 'notesSection', kind: 'section', label: 'Notes' },
        { id: 'notes', kind: 'field', parent: 'notesSection', field: 'notes' },
        // People issue (approve) and void through the workflows; the moves are their last steps.
        { id: 'openMove', kind: 'action', action: 'transition', ref: d.openEvent, hidden: true },
        {
          id: 'openRun',
          kind: 'action',
          action: 'workflow',
          ref: `workflow:${obj}.open`,
          label: d.key === 'invoice' ? 'Issue invoice' : 'Approve bill',
          showWhen: { stages: ['draft'] },
        },
        {
          id: 'voidRun',
          kind: 'action',
          action: 'workflow',
          ref: `workflow:${obj}.void`,
          label: d.key === 'invoice' ? 'Void invoice' : 'Void bill',
          showWhen: { stages: [d.open] },
        },
        { id: 'documentTab', kind: 'tab', label: d.singular },
        {
          id: 'paper',
          kind: 'block',
          parent: 'documentTab',
          block: 'document',
          fields: [d.party, 'date', 'dueDate', 'reference'],
          // What the other side reads: no internal accounts.
          columns: ['description', 'quantity', 'unitPrice', 'taxCode', 'net'],
          totals: ['subtotal', 'tax', 'total'],
        },
        { id: 'linesTab', kind: 'tab', label: 'Lines' },
        {
          id: 'lines',
          kind: 'block',
          parent: 'linesTab',
          block: 'lines',
          columns: ['description', 'account', 'quantity', 'unitPrice', 'taxCode', 'net', 'tax', 'gross'],
          totals: ['subtotal', 'tax', 'total'],
        },
        { id: 'paymentsTab', kind: 'tab', label: 'Payments' },
        {
          id: 'payments',
          kind: 'block',
          parent: 'paymentsTab',
          block: 'related',
          object: `${NS}.allocation`,
          via: d.key,
          columns: ['payment', 'amount'],
        },
        { id: 'ledgerTab', kind: 'tab', label: 'Ledger' },
        {
          id: 'ledger',
          kind: 'block',
          parent: 'ledgerTab',
          block: 'related',
          object: `${NS}.entry`,
          via: d.key,
          columns: ['number', 'date', 'totalDebit', 'status'],
        },
        { id: 'historyTab', kind: 'tab', label: 'History' },
        { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
      ],
    }),
    // The ledger entries a document posted.
    // One entry per document: a second posting of the same document is refused by the database.
    field('entry', d.key, 'relation', d.singular, { target: obj, unique: true }),
  ];
}
