import {
  ACCOUNTANTS,
  clearDrafts,
  define,
  f,
  field,
  NS,
  object,
  onlyWhen,
  options,
  statementReport,
  type Entry,
  type Props,
} from './build';
import { agingExtras } from './reports';

/**
 * Receivables and payables (spec section 4): contacts, tax codes, customer invoices, supplier bills,
 * payments with allocations, the workflows that post them (posting rules as data), and aging.
 */

/** How a payment's ledger lines describe themselves. */
const PAYMENT_TEXT =
  'IF(record.direction = "received", "Payment received", "Payment sent") & IF(ISBLANK(record.reference), "", " " & record.reference)';

const money2 = (x: string, cur: string): string => `MONEY(ROUND(${x}, 0.01, "half-up"), ${cur})`;

// ---------------------------------------------------------------------------------------------
// Contacts and tax codes
// ---------------------------------------------------------------------------------------------

const contacts: Entry[] = [
  object('contact', 'Contact', 'Contacts', { titleField: 'name', icon: 'users', picture: { kind: 'company' } }),
  field('contact', 'name', 'text', 'Name', { required: true }),
  field('contact', 'isCustomer', 'boolean', 'Customer', { defaultValue: true }),
  field('contact', 'isSupplier', 'boolean', 'Supplier', { defaultValue: false }),
  field('contact', 'email', 'email', 'Email'),
  field('contact', 'phone', 'phone', 'Phone'),
  field('contact', 'termsDays', 'integer', 'Payment terms (days)', { defaultValue: 30 }),
  field('contact', 'notes', 'longText', 'Notes'),
  define(`model:${NS}.contactRules`, 'model', {
    name: 'Contact rules',
    object: `${NS}.contact`,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'terms', kind: 'input', name: 'termsDays', type: 'number' },
      {
        id: 'termsRange',
        kind: 'check',
        name: 'termsRange',
        formula: 'ISBLANK(termsDays) OR (termsDays >= 0 AND termsDays <= 365)',
        message: 'Payment terms are between 0 and 365 days',
      },
    ],
  }),
];

const taxCodes: Entry[] = [
  object('taxCode', 'Tax code', 'Tax codes', { titleField: 'name', icon: 'receipt' }),
  field('taxCode', 'code', 'text', 'Code', { required: true, unique: true, maxLength: 20 }),
  field('taxCode', 'name', 'text', 'Name', { required: true }),
  field('taxCode', 'rate', 'decimal', 'Rate', { required: true, scale: 4, description: 'As a fraction: 0.16 is 16%' }),
  field('taxCode', 'use', 'select', 'Used on', { required: true, ...options(['sales', 'Sales'], ['purchases', 'Purchases']) }),
  field('taxCode', 'account', 'relation', 'Posts to', { target: `${NS}.account`, required: true }),
  field('taxCode', 'active', 'boolean', 'Active', { defaultValue: true }),
  define(`model:${NS}.taxCodeRules`, 'model', {
    name: 'Tax code rules',
    object: `${NS}.taxCode`,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'rate', kind: 'input', name: 'rate', type: 'number' },
      {
        id: 'range',
        kind: 'check',
        name: 'range',
        formula: 'ISBLANK(rate) OR (rate >= 0 AND rate < 1)',
        message: 'A rate is a fraction from 0 to under 1 (0.16 is 16%)',
      },
    ],
  }),
];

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

const INVOICE: DocSpec = {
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
const BILL: DocSpec = {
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

function document(d: DocSpec): Entry[] {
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

// ---------------------------------------------------------------------------------------------
// Payments and allocations
// ---------------------------------------------------------------------------------------------

const payments: Entry[] = [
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

// ---------------------------------------------------------------------------------------------
// Aging
// ---------------------------------------------------------------------------------------------

function aging(doc: 'invoice' | 'bill', party: 'customer' | 'supplier', open: string, name: string, icon: string): Entry {
  const bucket = (id: string, label: string, from?: number, to?: number): Props => ({
    id,
    kind: 'section',
    label,
    filter: [
      ...(from !== undefined ? [{ field: 'dueDate', op: 'lt', value: { days: from } }] : []),
      ...(to !== undefined ? [{ field: 'dueDate', op: 'gte', value: { days: to } }] : []),
    ],
    by: party,
    labelFields: ['name'],
    hideEmpty: true,
  });
  return define(
    `report:${NS}.${doc}Aging`,
    'report',
    statementReport(
      {
        name,
        description: `What is still to be ${doc === 'invoice' ? 'received' : 'paid'}, by days past the due date, on balances as they are now.`,
        icon,
        object: `${NS}.${doc}`,
        date: 'date',
        period: 'asOf',
        filter: [{ field: 'status', op: 'eq', value: open }],
        sums: { balance: 'balance' },
        value: { add: ['balance'] },
        columns: [{ id: 'balance', label: 'Balance', show: 'value' }],
        elements: [
          bucket('current', 'Not yet due', undefined, 0),
          bucket('days30', '1 to 30 days past due', 0, -30),
          bucket('days60', '31 to 60 days past due', -30, -60),
          bucket('days90', '61 to 90 days past due', -60, -90),
          bucket('over90', 'More than 90 days past due', -90),
          { id: 'total', kind: 'total', label: 'Total', of: ['current', 'days30', 'days60', 'days90', 'over90'].map((row) => ({ row })) },
        ],
      },
      agingExtras(doc, party, open),
    ),
  );
}

/** Starter tax codes, created by setup after the chart: edit their rates to your country's. */
export const starterTaxCodes: Props[] = [
  {
    id: 'taxPayable',
    type: 'recordFind',
    object: `${NS}.account`,
    filter: [{ field: 'role', op: 'eq', value: 'taxCollected' }],
    limit: 1,
  },
  {
    id: 'taxReceivable',
    type: 'recordFind',
    object: `${NS}.account`,
    filter: [{ field: 'role', op: 'eq', value: 'taxPaid' }],
    limit: 1,
  },
  ...(
    [
      ['salesTax', 'S16', 'Sales tax 16%', '0.16', 'sales', 'FIRST(taxPayable).id'],
      ['salesExempt', 'S0', 'Sales, no tax', '0', 'sales', 'FIRST(taxPayable).id'],
      ['purchaseTax', 'P16', 'Purchase tax 16%', '0.16', 'purchases', 'FIRST(taxReceivable).id'],
    ] as const
  ).map(([id, code, name, rate, use, account]) => ({
    id,
    type: 'recordCreate',
    object: `${NS}.taxCode`,
    values: { code, name, rate, use, account: f(account), active: true },
  })),
];

export const receivables: Entry[] = [
  ...contacts,
  ...taxCodes,
  ...document(INVOICE),
  ...document(BILL),
  ...payments,
  aging('invoice', 'customer', 'issued', 'Receivables aging', 'clipboard'),
  aging('bill', 'supplier', 'approved', 'Payables aging', 'clipboard'),
];
