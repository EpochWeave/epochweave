import { defineModule } from '@ew/sdk';
import {
  ACCOUNTANTS,
  BASE,
  baseCurrency,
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
import { bank } from './bank';
import { close } from './close';
import { revaluation } from './revaluation';
import { balanceSheetExtras, overview, profitAndLossExtras } from './reports';
import { receivables, starterTaxCodes } from './receivables';

/**
 * Accounting: double-entry bookkeeping as data (spec: docs/specs/accounting.md).
 *
 * - Chart of accounts: five types, report groups, roles the module relies on; the normal side is
 *   calculated from the type.
 * - Journals number their entries: `{journalCode}-{YYYY}-{####}`, given when an entry is posted.
 * - Journal entries: draft → posted → reversed. Posted and reversed entries are locked with their
 *   lines; posting needs two lines, equal debits and credits above zero, and a date in no closed
 *   period. Mistakes are corrected by reversing (a mirror entry), never by editing.
 * - Lines are typed in any currency; the company-currency debit and credit are calculated at the
 *   rate typed on the line, else the day's rate for the entry date (Settings > Currencies). The
 *   company currency is the workspace's base currency.
 * - Fiscal periods: open → closed; a closed period refuses postings.
 * - Setup creates a starter chart and journals once, as the workspace's own records.
 *
 * Nothing here is code: every rule is a model, flow or workflow a workspace can change.
 */
// ---------------------------------------------------------------------------------------------
// Chart of accounts
// ---------------------------------------------------------------------------------------------

const TYPES = options(
  ['asset', 'Asset', 'blue'],
  ['liability', 'Liability', 'amber'],
  ['equity', 'Equity', 'purple'],
  ['income', 'Income', 'green'],
  ['expense', 'Expense', 'red'],
);
/** Report groups: where an account sits on the statements. Each belongs to one type. */
const GROUPS: Record<string, [string, string][]> = {
  asset: [
    ['bankAndCash', 'Bank and cash'],
    ['receivable', 'Receivables'],
    ['currentAsset', 'Other current assets'],
    ['inventory', 'Inventory'],
    ['fixedAsset', 'Fixed assets'],
    ['otherAsset', 'Other non-current assets'],
  ],
  liability: [
    ['payable', 'Payables'],
    ['tax', 'Taxes'],
    ['currentLiability', 'Other current liabilities'],
    ['nonCurrentLiability', 'Non-current liabilities'],
  ],
  equity: [
    ['equity', 'Equity'],
    ['retainedEarnings', 'Retained earnings'],
  ],
  income: [
    ['revenue', 'Revenue'],
    ['otherIncome', 'Other income'],
  ],
  expense: [
    ['costOfSales', 'Cost of sales'],
    ['operatingExpense', 'Operating expenses'],
    ['otherExpense', 'Other expenses'],
  ],
};
const groupList = (type: string): string => `[${(GROUPS[type] ?? []).map(([k]) => `"${k}"`).join(', ')}]`;

/** A starter chart: generic, no country rules. Created once by setup as the workspace's records. */
const BALANCE_SHEET: [string, string, string, string, string][] = [
  ['1000', 'Cash on hand', 'asset', 'bankAndCash', ''],
  ['1010', 'Bank account', 'asset', 'bankAndCash', 'bank'],
  ['1020', 'Mobile money', 'asset', 'bankAndCash', 'bank'],
  ['1100', 'Accounts receivable', 'asset', 'receivable', 'receivable'],
  ['1150', 'Other receivables', 'asset', 'currentAsset', ''],
  ['1200', 'Inventory', 'asset', 'inventory', ''],
  ['1300', 'Prepaid expenses', 'asset', 'currentAsset', ''],
  ['1400', 'Tax receivable', 'asset', 'currentAsset', 'taxPaid'],
  ['1500', 'Equipment', 'asset', 'fixedAsset', ''],
  ['1510', 'Furniture and fittings', 'asset', 'fixedAsset', ''],
  ['1520', 'Vehicles', 'asset', 'fixedAsset', ''],
  ['1590', 'Accumulated depreciation', 'asset', 'fixedAsset', ''],
  ['2000', 'Accounts payable', 'liability', 'payable', 'payable'],
  ['2100', 'Accrued expenses', 'liability', 'currentLiability', ''],
  ['2200', 'Tax payable', 'liability', 'tax', 'taxCollected'],
  ['2300', 'Payroll liabilities', 'liability', 'currentLiability', ''],
  ['2400', 'Customer deposits', 'liability', 'currentLiability', ''],
  ['2500', 'Short-term loans', 'liability', 'currentLiability', ''],
  ['2700', 'Long-term loans', 'liability', 'nonCurrentLiability', ''],
  ['3000', "Owner's capital", 'equity', 'equity', ''],
  ['3100', "Owner's drawings", 'equity', 'equity', ''],
  ['3200', 'Retained earnings', 'equity', 'retainedEarnings', 'retainedEarnings'],
  ['3900', 'Opening balance equity', 'equity', 'equity', 'openingBalance'],
];
const PROFIT_AND_LOSS: [string, string, string, string, string][] = [
  ['4000', 'Sales', 'income', 'revenue', ''],
  ['4100', 'Service income', 'income', 'revenue', ''],
  ['4900', 'Other income', 'income', 'otherIncome', ''],
  ['4910', 'Interest income', 'income', 'otherIncome', ''],
  ['4920', 'Exchange gains', 'income', 'otherIncome', 'exchangeGain'],
  ['4930', 'Unrealised exchange gains and losses', 'income', 'otherIncome', 'unrealisedExchange'],
  ['5000', 'Cost of goods sold', 'expense', 'costOfSales', ''],
  ['6000', 'Salaries and wages', 'expense', 'operatingExpense', ''],
  ['6100', 'Rent', 'expense', 'operatingExpense', ''],
  ['6200', 'Utilities', 'expense', 'operatingExpense', ''],
  ['6300', 'Telephone and internet', 'expense', 'operatingExpense', ''],
  ['6400', 'Transport and fuel', 'expense', 'operatingExpense', ''],
  ['6500', 'Marketing', 'expense', 'operatingExpense', ''],
  ['6600', 'Office supplies', 'expense', 'operatingExpense', ''],
  ['6700', 'Repairs and maintenance', 'expense', 'operatingExpense', ''],
  ['6800', 'Professional fees', 'expense', 'operatingExpense', ''],
  ['6900', 'Bank charges', 'expense', 'operatingExpense', ''],
  ['6950', 'Depreciation', 'expense', 'operatingExpense', ''],
  ['7000', 'Interest expense', 'expense', 'otherExpense', ''],
  ['7100', 'Exchange losses', 'expense', 'otherExpense', 'exchangeLoss'],
  ['7900', 'Rounding differences', 'expense', 'otherExpense', 'rounding'],
];
const JOURNALS: [string, string, string][] = [
  ['GJ', 'General journal', 'general'],
  ['SJ', 'Sales journal', 'sales'],
  ['PJ', 'Purchases journal', 'purchases'],
  ['BNK', 'Bank journal', 'bank'],
  ['CSH', 'Cash journal', 'cash'],
];
const literal = (rows: string[][], keys: string[]): string =>
  `[${rows.map((r) => `{${keys.map((k, i) => `${k}: ${JSON.stringify(r[i] ?? '')}`).join(', ')}}`).join(', ')}]`;

const accounts: Entry[] = [
  object('account', 'Account', 'Accounts', { titleField: 'name', icon: 'book', layout: `layout:${NS}.account` }),
  field('account', 'code', 'text', 'Code', { required: true, unique: true, maxLength: 20 }),
  field('account', 'name', 'text', 'Name', { required: true }),
  field('account', 'type', 'select', 'Type', { required: true, ...TYPES }),
  field('account', 'group', 'select', 'Report group', {
    required: true,
    ...options(...Object.values(GROUPS).flat()),
  }),
  field('account', 'normalBalance', 'select', 'Normal balance', options(['debit', 'Debit'], ['credit', 'Credit'])),
  field(
    'account',
    'role',
    'select',
    'Used for',
    options(
      ['bank', 'Bank or cash'],
      ['receivable', 'Receivables'],
      ['payable', 'Payables'],
      ['taxCollected', 'Tax collected'],
      ['taxPaid', 'Tax paid'],
      ['retainedEarnings', 'Retained earnings'],
      ['openingBalance', 'Opening balances'],
      ['rounding', 'Rounding'],
      ['exchangeGain', 'Exchange gains'],
      ['exchangeLoss', 'Exchange losses'],
      ['unrealisedExchange', 'Unrealised exchange gains and losses'],
    ),
  ),
  field('account', 'parent', 'relation', 'Parent account', { target: `${NS}.account` }),
  field('account', 'postable', 'boolean', 'Takes postings', { defaultValue: true }),
  field('account', 'archived', 'boolean', 'Archived', { defaultValue: false }),
  field('account', 'description', 'longText', 'Description'),
  define(`model:${NS}.accountSide`, 'model', {
    name: 'Normal balance',
    description: 'Assets and expenses grow with debits; liabilities, equity and income with credits.',
    object: `${NS}.account`,
    purpose: 'calculation',
    on: 'save',
    elements: [
      { id: 'type', kind: 'input', name: 'type', type: 'text' },
      { id: 'side', kind: 'value', name: 'normalBalance', formula: 'IF(type = "asset" OR type = "expense", "debit", "credit")' },
      { id: 'ex.asset', kind: 'example', name: 'An asset is debit', input: { type: 'asset' }, expect: { normalBalance: 'debit' } },
      { id: 'ex.income', kind: 'example', name: 'Income is credit', input: { type: 'income' }, expect: { normalBalance: 'credit' } },
    ],
  }),
  define(`model:${NS}.accountRules`, 'model', {
    name: 'Account rules',
    object: `${NS}.account`,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'type', kind: 'input', name: 'type', type: 'text' },
      { id: 'group', kind: 'input', name: 'group', type: 'text' },
      { id: 'parent', kind: 'input', name: 'parent', type: { record: { type: 'text' } } },
      {
        id: 'groupFitsType',
        kind: 'check',
        name: 'groupFitsType',
        formula: `ISBLANK(type) OR ISBLANK(group) OR IF(type = "asset", CONTAINS(${groupList('asset')}, group), IF(type = "liability", CONTAINS(${groupList('liability')}, group), IF(type = "equity", CONTAINS(${groupList('equity')}, group), IF(type = "income", CONTAINS(${groupList('income')}, group), CONTAINS(${groupList('expense')}, group)))))`,
        message: 'The report group must belong to the account type (for example, Payables is a liability group)',
      },
      {
        id: 'parentSameType',
        kind: 'check',
        name: 'parentSameType',
        formula: 'ISBLANK(parent) OR parent.type = type',
        message: 'A parent account must have the same type',
      },
    ],
  }),
];

const journals: Entry[] = [
  object('journal', 'Journal', 'Journals', { titleField: 'name', icon: 'library' }),
  field('journal', 'code', 'text', 'Code', { required: true, unique: true, maxLength: 10 }),
  field('journal', 'name', 'text', 'Name', { required: true }),
  field(
    'journal',
    'kind',
    'select',
    'Kind',
    options(['general', 'General'], ['sales', 'Sales'], ['purchases', 'Purchases'], ['bank', 'Bank'], ['cash', 'Cash']),
  ),
  field('journal', 'defaultAccount', 'relation', 'Default account', { target: `${NS}.account` }),
  field('journal', 'description', 'longText', 'Description'),
];

// ---------------------------------------------------------------------------------------------
// Fiscal periods
// ---------------------------------------------------------------------------------------------

const periods: Entry[] = [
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

// ---------------------------------------------------------------------------------------------
// Journal entries and lines
// ---------------------------------------------------------------------------------------------

const ofEntry = (measure: 'sum' | 'count', fieldKey?: string): Props => ({
  measure,
  object: `${NS}.line`,
  ...(fieldKey !== undefined ? { field: fieldKey } : {}),
  where: [{ field: 'entry', op: 'eq', this: 'id' }],
});

const entries: Entry[] = [
  object('entry', 'Journal entry', 'Journal entries', { titleField: 'number', icon: 'notebook-pen', layout: `layout:${NS}.entry` }),
  field('entry', 'number', 'text', 'Number', {
    sequence: { pattern: '{journalCode}-{YYYY}-{####}', on: 'posted', date: 'date', patternSetting: 'accounting.entryNumbering' },
  }),
  field('entry', 'date', 'date', 'Date', { required: true }),
  field('entry', 'journal', 'relation', 'Journal', { target: `${NS}.journal`, required: true }),
  field('entry', 'journalCode', 'text', 'Journal code', { hidden: true }),
  field('entry', 'reference', 'text', 'Reference'),
  field('entry', 'memo', 'text', 'Memo'),
  field('entry', 'notes', 'longText', 'Notes', { editableWhenLocked: true }),
  field('entry', 'reversalOf', 'relation', 'Reverses', { target: `${NS}.entry` }),
  field('entry', 'yearEnd', 'relation', 'Closes year', { target: `${NS}.yearEnd` }),
  field('entry', 'totalDebit', 'money', 'Total debit'),
  field('entry', 'totalCredit', 'money', 'Total credit'),
  field('entry', 'difference', 'money', 'Difference'),
  field('entry', 'lineCount', 'integer', 'Lines'),
  field(
    'entry',
    'status',
    'status',
    'Status',
    options(['draft', 'Draft', 'gray'], ['posted', 'Posted', 'green'], ['reversed', 'Reversed', 'amber']),
  ),
  define(`flow:${NS}.entry`, 'flow', {
    object: `${NS}.entry`,
    field: 'status',
    name: 'Journal entry',
    description: 'Posted entries are part of the ledger and never change; reverse one to correct it.',
    initial: 'draft',
    states: {
      draft: { label: 'Draft', on: { post: { target: 'posted', label: 'Post', guard: `model:${NS}.postingRules`, roles: ACCOUNTANTS } } },
      posted: {
        label: 'Posted',
        lock: true,
        on: { reverse: { target: 'reversed', label: 'Mark reversed', guard: `model:${NS}.reversalRules`, roles: ACCOUNTANTS } },
      },
      reversed: { label: 'Reversed', lock: true, type: 'final' },
    },
  }),
  define(`model:${NS}.entryTotals`, 'model', {
    name: 'Entry totals',
    object: `${NS}.entry`,
    purpose: 'calculation',
    on: 'save',
    aggregates: { debitSum: ofEntry('sum', 'debit'), creditSum: ofEntry('sum', 'credit'), lines: ofEntry('count') },
    elements: [
      { id: 'debitSum', kind: 'input', name: 'debitSum', type: 'money' },
      { id: 'creditSum', kind: 'input', name: 'creditSum', type: 'money' },
      { id: 'lines', kind: 'input', name: 'lines', type: 'number' },
      { id: 'journal', kind: 'input', name: 'journal', type: { record: { code: 'text' } } },
      { id: 'totalDebit', kind: 'value', name: 'totalDebit', formula: 'debitSum' },
      { id: 'totalCredit', kind: 'value', name: 'totalCredit', formula: 'creditSum' },
      {
        id: 'difference',
        kind: 'value',
        name: 'difference',
        formula:
          'IF(ISBLANK(debitSum), IF(ISBLANK(creditSum), NULL, MONEY(0, CURRENCY(creditSum)) - creditSum), IF(ISBLANK(creditSum), debitSum, debitSum - creditSum))',
      },
      { id: 'lineCount', kind: 'value', name: 'lineCount', formula: 'lines' },
      { id: 'journalCode', kind: 'value', name: 'journalCode', formula: 'IF(ISBLANK(journal), NULL, journal.code)' },
    ],
  }),
  define(`model:${NS}.postingRules`, 'model', {
    name: 'Ready to post',
    description: 'Checked when posting, again under the entry’s lock, against the lines as they are.',
    object: `${NS}.entry`,
    purpose: 'validation',
    on: 'manual',
    aggregates: {
      debitSum: ofEntry('sum', 'debit'),
      creditSum: ofEntry('sum', 'credit'),
      lines: ofEntry('count'),
      closedPeriods: {
        measure: 'count',
        object: `${NS}.period`,
        where: [
          { field: 'status', op: 'eq', value: 'closed' },
          { field: 'start', op: 'lte', this: 'date' },
          { field: 'end', op: 'gte', this: 'date' },
        ],
      },
      closedYears: {
        measure: 'count',
        object: `${NS}.yearEnd`,
        where: [
          { field: 'status', op: 'eq', value: 'closed' },
          { field: 'start', op: 'lte', this: 'date' },
          { field: 'end', op: 'gte', this: 'date' },
        ],
      },
    },
    elements: [
      { id: 'debitSum', kind: 'input', name: 'debitSum', type: 'money' },
      { id: 'creditSum', kind: 'input', name: 'creditSum', type: 'money' },
      { id: 'lines', kind: 'input', name: 'lines', type: 'number' },
      { id: 'closedPeriods', kind: 'input', name: 'closedPeriods', type: 'number' },
      { id: 'closedYears', kind: 'input', name: 'closedYears', type: 'number' },
      { id: 'twoLines', kind: 'check', name: 'twoLines', formula: 'lines >= 2', message: 'A journal entry needs at least two lines' },
      {
        id: 'amounts',
        kind: 'check',
        name: 'amounts',
        formula: 'NOT ISBLANK(debitSum) AND AMOUNT(debitSum) > 0',
        message: 'The entry has no amounts',
      },
      {
        id: 'balanced',
        kind: 'check',
        name: 'balanced',
        formula: 'NOT ISBLANK(debitSum) AND NOT ISBLANK(creditSum) AND debitSum = creditSum',
        message: 'Debits and credits must be equal',
      },
      {
        id: 'openPeriod',
        kind: 'check',
        name: 'openPeriod',
        formula: 'closedPeriods = 0',
        message: 'The entry’s date is in a closed period',
      },
      {
        id: 'openYear',
        kind: 'check',
        name: 'openYear',
        formula: 'closedYears = 0',
        message: 'The entry’s date is in a closed year; reopen the year to post in it',
      },
    ],
  }),
  define(`model:${NS}.reversalRules`, 'model', {
    name: 'Reversed by a posted entry',
    object: `${NS}.entry`,
    purpose: 'validation',
    on: 'manual',
    aggregates: {
      mirrors: {
        measure: 'count',
        object: `${NS}.entry`,
        where: [
          { field: 'reversalOf', op: 'eq', this: 'id' },
          { field: 'status', op: 'eq', value: 'posted' },
        ],
      },
    },
    elements: [
      { id: 'mirrors', kind: 'input', name: 'mirrors', type: 'number' },
      { id: 'yearEnd', kind: 'input', name: 'yearEnd', type: { record: { status: 'text' } } },
      {
        id: 'closingEntry',
        kind: 'check',
        name: 'closingEntry',
        formula: 'ISBLANK(yearEnd) OR yearEnd.status = "open"',
        message: 'Not the closing entry of a closed year (reopen the year to undo one)',
      },
      {
        id: 'mirrored',
        kind: 'check',
        name: 'mirrored',
        formula: 'mirrors >= 1',
        message: 'Use Reverse entry: it posts the reversing entry first',
      },
    ],
  }),

  object('line', 'Journal line', 'Journal lines', { titleField: 'description', icon: 'list', hidden: true }),
  field('line', 'entry', 'relation', 'Journal entry', { target: `${NS}.entry`, parent: true, required: true }),
  field('line', 'account', 'relation', 'Account', { target: `${NS}.account`, required: true }),
  field('line', 'description', 'text', 'Description'),
  field('line', 'debitAmount', 'money', 'Debit'),
  field('line', 'creditAmount', 'money', 'Credit'),
  field('line', 'rate', 'decimal', 'Exchange rate', {
    scale: 6,
    description: 'Leave empty to use the rate for the entry date from Settings > Currencies',
  }),
  field('line', 'appliedRate', 'decimal', 'Rate used', { scale: 6 }),
  field('line', 'debit', 'money', 'Debit (company currency)'),
  field('line', 'credit', 'money', 'Credit (company currency)'),
  define(`model:${NS}.line`, 'model', {
    name: 'Journal line',
    description: 'One side per line, above zero, on an open ledger account; amounts in another currency need a rate.',
    object: `${NS}.line`,
    purpose: 'calculation',
    on: 'save',
    settings: BASE,
    rates: { marketRate: { amount: ['debitAmount', 'creditAmount'], date: 'entry.date' } },
    elements: [
      { id: 'debitAmount', kind: 'input', name: 'debitAmount', type: 'money' },
      { id: 'creditAmount', kind: 'input', name: 'creditAmount', type: 'money' },
      { id: 'rate', kind: 'input', name: 'rate', type: 'number' },
      { id: 'marketRate', kind: 'input', name: 'marketRate', type: 'number' },
      { id: 'account', kind: 'input', name: 'account', type: { record: { postable: 'bool', archived: 'bool', currency: 'text' } } },
      { id: 'entry', kind: 'input', name: 'entry', type: { record: { revaluation: 'text' } } },
      baseCurrency(),
      {
        id: 'appliedRate',
        kind: 'value',
        name: 'appliedRate',
        formula: 'IF(ISBLANK(amount), NULL, IF(CURRENCY(amount) = baseCurrency, 1, IF(NOT ISBLANK(rate) AND rate > 0, rate, marketRate)))',
      },
      {
        id: 'toBase',
        kind: 'function',
        name: 'toBase',
        parameters: [
          { name: 'x', type: 'money' },
          { name: 'r', type: 'number' },
          { name: 'b', type: 'text' },
        ],
        formula: 'IF(ISBLANK(x), NULL, IF(CURRENCY(x) = b, x, IF(ISBLANK(r), NULL, MONEY(ROUND(AMOUNT(x) * r, 0.01, "half-up"), b))))',
      },
      { id: 'amount', kind: 'value', name: 'amount', formula: 'IF(ISBLANK(debitAmount), creditAmount, debitAmount)' },
      { id: 'debit', kind: 'value', name: 'debit', formula: 'toBase(debitAmount, appliedRate, baseCurrency)' },
      { id: 'credit', kind: 'value', name: 'credit', formula: 'toBase(creditAmount, appliedRate, baseCurrency)' },
      {
        id: 'oneSide',
        kind: 'check',
        name: 'oneSide',
        formula: 'ISBLANK(debitAmount) <> ISBLANK(creditAmount)',
        message: 'Give a debit or a credit on each line, not both',
      },
      {
        id: 'positive',
        kind: 'check',
        name: 'positive',
        formula: 'ISBLANK(amount) OR AMOUNT(amount) > 0',
        message: 'Amounts must be more than zero; use the other side for the opposite',
      },
      {
        id: 'rateGiven',
        kind: 'check',
        name: 'rateGiven',
        formula: 'ISBLANK(amount) OR NOT ISBLANK(appliedRate)',
        message: 'There is no exchange rate for this currency on the entry date: type one on the line, or add it in Settings > Currencies',
      },
      {
        id: 'heldIn',
        kind: 'check',
        name: 'heldIn',
        // A revaluation (and its reversal) adjusts only the company-currency value of such an account.
        formula:
          'ISBLANK(amount) OR ISBLANK(account) OR ISBLANK(account.currency) OR account.currency = "" OR CURRENCY(amount) = account.currency OR (NOT ISBLANK(entry) AND NOT ISBLANK(entry.revaluation))',
        message: 'This account is held in another currency: enter the amount in that currency',
      },
      {
        id: 'openAccount',
        kind: 'check',
        name: 'openAccount',
        formula: 'IF(ISBLANK(account), TRUE, account.postable <> FALSE AND account.archived <> TRUE)',
        message: 'Post to an open ledger account (not a group account or an archived one)',
      },
      {
        id: 'ex.base',
        kind: 'example',
        name: 'A company-currency debit',
        asOf: '2026-12-01',
        input: {
          debitAmount: { amount: '1500', currency: 'KES' },
          creditAmount: null,
          rate: null,
          marketRate: null,
          account: null,
          entry: null,
          baseCurrency: 'KES',
        },
        expect: { debit: { amount: '1500', currency: 'KES' }, credit: null, appliedRate: '1' },
      },
      {
        id: 'ex.foreign',
        kind: 'example',
        name: 'A dollar credit at a typed 129.5, whatever the day’s rate',
        asOf: '2026-12-01',
        input: {
          debitAmount: null,
          creditAmount: { amount: '10', currency: 'USD' },
          rate: '129.5',
          marketRate: '130',
          account: null,
          entry: null,
          baseCurrency: 'KES',
        },
        expect: { debit: null, credit: { amount: '1295.00', currency: 'KES' }, appliedRate: '129.5' },
      },
      {
        id: 'ex.market',
        kind: 'example',
        name: 'A dollar debit at the day’s rate when none is typed',
        asOf: '2026-12-01',
        input: {
          debitAmount: { amount: '10.03', currency: 'USD' },
          creditAmount: null,
          rate: null,
          marketRate: '129.5',
          account: null,
          entry: null,
          baseCurrency: 'KES',
        },
        expect: { debit: { amount: '1298.89', currency: 'KES' }, credit: null, appliedRate: '129.5' },
      },
      {
        id: 'ex.noRate',
        kind: 'example',
        name: 'No rate anywhere is refused',
        asOf: '2026-12-01',
        input: {
          debitAmount: { amount: '10', currency: 'USD' },
          creditAmount: null,
          rate: null,
          marketRate: null,
          account: null,
          entry: null,
          baseCurrency: 'KES',
        },
        error: 'no exchange rate',
      },
      {
        id: 'ex.both',
        kind: 'example',
        name: 'Both sides on one line is refused',
        asOf: '2026-12-01',
        input: {
          debitAmount: { amount: '1', currency: 'KES' },
          creditAmount: { amount: '1', currency: 'KES' },
          rate: null,
          marketRate: null,
          account: null,
          entry: null,
          baseCurrency: 'KES',
        },
        error: 'not both',
      },
    ],
  }),
];

// ---------------------------------------------------------------------------------------------
// Workflows: reversal and setup
// ---------------------------------------------------------------------------------------------

const workflows: Entry[] = [
  define(`workflow:${NS}.reverse`, 'workflow', {
    name: 'Reverse entry',
    description:
      'Corrects a posted entry the way the ledger allows: posts a mirror entry dated today with debits and credits swapped, then marks the original reversed.',
    trigger: { type: 'manual', object: `${NS}.entry` },
    steps: [
      onlyWhen(
        'reversible',
        'record.status = "posted" AND ISBLANK(record.yearEnd)',
        [
          {
            id: 'mirror',
            type: 'recordCreate',
            object: `${NS}.entry`,
            values: {
              date: f('today'),
              journal: f('record.journal'),
              reference: f('"Reversal of " & record.number'),
              memo: f('record.memo'),
              reversalOf: f('record.id'),
            },
          },
          {
            id: 'lines',
            type: 'recordFind',
            object: `${NS}.line`,
            filter: [{ field: 'entry', op: 'eq', value: f('record.id') }],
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
          { id: 'markReversed', type: 'recordTransition', object: `${NS}.entry`, record: f('record.id'), event: 'reverse' },
        ],
        { object: `${NS}.entry`, event: 'reverse' },
      ),
    ],
  }),
  define(`workflow:${NS}.setup`, 'workflow', {
    name: 'Set up accounting',
    description: 'Creates a starter chart of accounts and journals, once. They are yours to rename, extend or archive.',
    trigger: { type: 'manual' },
    steps: [
      { id: 'existing', type: 'recordFind', object: `${NS}.account`, limit: 1 },
      {
        id: 'once',
        type: 'branch',
        branches: [
          {
            when: 'COUNT(existing) = 0',
            label: 'No accounts yet',
            steps: [
              {
                id: 'balanceSheet',
                type: 'iterator',
                over: f(literal(BALANCE_SHEET, ['code', 'name', 'type', 'group', 'role'])),
                steps: [createAccount('bsAccount')],
              },
              {
                id: 'profitAndLoss',
                type: 'iterator',
                over: f(literal(PROFIT_AND_LOSS, ['code', 'name', 'type', 'group', 'role'])),
                steps: [createAccount('plAccount')],
              },
              {
                id: 'journals',
                type: 'iterator',
                over: f(literal(JOURNALS, ['code', 'name', 'kind'])),
                steps: [
                  {
                    id: 'journal',
                    type: 'recordCreate',
                    object: `${NS}.journal`,
                    values: { code: f('item.code'), name: f('item.name'), kind: f('item.kind') },
                  },
                ],
              },
              ...starterTaxCodes,
            ],
          },
        ],
      },
    ],
  }),
];

function createAccount(id: string): Props {
  return {
    id,
    type: 'recordCreate',
    object: `${NS}.account`,
    values: {
      code: f('item.code'),
      name: f('item.name'),
      type: f('item.type'),
      group: f('item.group'),
      role: f('IF(item.role = "", NULL, item.role)'),
      postable: true,
      archived: false,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Pages and views
// ---------------------------------------------------------------------------------------------

const pages: Entry[] = [
  define(`layout:${NS}.entry`, 'layout', {
    name: 'Journal entry',
    template: 'standard',
    elements: [
      { id: 'stage', kind: 'section', stage: true, label: 'Status' },
      { id: 'details', kind: 'section', label: 'Entry' },
      { id: 'number', kind: 'field', parent: 'details', field: 'number' },
      { id: 'date', kind: 'field', parent: 'details', field: 'date' },
      { id: 'journal', kind: 'field', parent: 'details', field: 'journal' },
      { id: 'reference', kind: 'field', parent: 'details', field: 'reference' },
      { id: 'memo', kind: 'field', parent: 'details', field: 'memo' },
      { id: 'reversalOf', kind: 'field', parent: 'details', field: 'reversalOf' },
      { id: 'yearEnd', kind: 'field', parent: 'details', field: 'yearEnd' },
      { id: 'totals', kind: 'section', label: 'Totals' },
      { id: 'totalDebit', kind: 'field', parent: 'totals', field: 'totalDebit' },
      { id: 'totalCredit', kind: 'field', parent: 'totals', field: 'totalCredit' },
      { id: 'difference', kind: 'field', parent: 'totals', field: 'difference' },
      { id: 'notesSection', kind: 'section', label: 'Notes' },
      { id: 'notes', kind: 'field', parent: 'notesSection', field: 'notes' },
      // People post and reverse; "Mark reversed" is the reversal workflow's own last step.
      { id: 'post', kind: 'action', action: 'transition', ref: 'post', label: 'Post' },
      {
        id: 'reverse',
        kind: 'action',
        action: 'workflow',
        ref: `workflow:${NS}.reverse`,
        label: 'Reverse entry',
        showWhen: { stages: ['posted'] },
      },
      { id: 'linesTab', kind: 'tab', label: 'Lines' },
      {
        id: 'figures',
        kind: 'block',
        parent: 'linesTab',
        block: 'highlights',
        figures: [
          { id: 'debit', field: 'totalDebit' },
          { id: 'credit', field: 'totalCredit' },
          { id: 'difference', field: 'difference' },
        ],
      },
      {
        id: 'lines',
        kind: 'block',
        parent: 'linesTab',
        block: 'lines',
        columns: ['account', 'description', 'debitAmount', 'creditAmount', 'debit', 'credit'],
        totals: ['totalDebit', 'totalCredit'],
      },
      { id: 'reversalsTab', kind: 'tab', label: 'Reversals' },
      {
        id: 'reversals',
        kind: 'block',
        parent: 'reversalsTab',
        block: 'related',
        object: `${NS}.entry`,
        via: 'reversalOf',
        add: false,
        columns: ['number', 'date', 'reference', 'totalDebit', 'status'],
      },
      { id: 'historyTab', kind: 'tab', label: 'History' },
      { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
    ],
  }),
  define(`layout:${NS}.account`, 'layout', {
    name: 'Account',
    template: 'standard',
    elements: [
      { id: 'details', kind: 'section', label: 'Account' },
      { id: 'code', kind: 'field', parent: 'details', field: 'code' },
      { id: 'type', kind: 'field', parent: 'details', field: 'type' },
      { id: 'group', kind: 'field', parent: 'details', field: 'group' },
      { id: 'normalBalance', kind: 'field', parent: 'details', field: 'normalBalance' },
      { id: 'role', kind: 'field', parent: 'details', field: 'role' },
      { id: 'parent', kind: 'field', parent: 'details', field: 'parent' },
      { id: 'settings', kind: 'section', label: 'Use' },
      { id: 'postable', kind: 'field', parent: 'settings', field: 'postable' },
      { id: 'archived', kind: 'field', parent: 'settings', field: 'archived' },
      { id: 'description', kind: 'field', parent: 'settings', field: 'description' },
      { id: 'postingsTab', kind: 'tab', label: 'Postings' },
      {
        id: 'postings',
        kind: 'block',
        parent: 'postingsTab',
        block: 'related',
        object: `${NS}.line`,
        via: 'account',
        columns: ['entry', 'description', 'debit', 'credit'],
      },
      { id: 'childrenTab', kind: 'tab', label: 'Sub-accounts' },
      { id: 'children', kind: 'block', parent: 'childrenTab', block: 'related', object: `${NS}.account`, via: 'parent' },
      { id: 'historyTab', kind: 'tab', label: 'History' },
      { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
    ],
  }),
  define(`view:${NS}.drafts`, 'view', {
    object: `${NS}.entry`,
    name: 'Drafts',
    kind: 'table',
    filter: [{ field: 'status', op: 'eq', value: 'draft' }],
    sort: [{ field: 'date', direction: 'desc' }],
    elements: [
      { id: 'date', field: 'date' },
      { id: 'journal', field: 'journal' },
      { id: 'reference', field: 'reference' },
      { id: 'memo', field: 'memo' },
      { id: 'totalDebit', field: 'totalDebit' },
      { id: 'difference', field: 'difference' },
    ],
  }),
  define(`view:${NS}.ledger`, 'view', {
    object: `${NS}.entry`,
    name: 'Posted',
    kind: 'table',
    filter: [{ field: 'status', op: 'in', value: ['posted', 'reversed'] }],
    sort: [{ field: 'date', direction: 'desc' }],
    elements: [
      { id: 'number', field: 'number' },
      { id: 'date', field: 'date' },
      { id: 'journal', field: 'journal' },
      { id: 'reference', field: 'reference' },
      { id: 'memo', field: 'memo' },
      { id: 'totalDebit', field: 'totalDebit' },
      { id: 'status', field: 'status' },
    ],
  }),
  define(`view:${NS}.chart`, 'view', {
    object: `${NS}.account`,
    name: 'Chart of accounts',
    kind: 'table',
    filter: [{ field: 'archived', op: 'neq', value: true }],
    sort: [{ field: 'code', direction: 'asc' }],
    elements: [
      { id: 'code', field: 'code' },
      { id: 'name', field: 'name' },
      { id: 'type', field: 'type' },
      { id: 'group', field: 'group' },
      { id: 'role', field: 'role' },
    ],
  }),
];

// ---------------------------------------------------------------------------------------------
// Reports: calculated from posted lines when opened, never stored
// ---------------------------------------------------------------------------------------------

/** Every report reads posted lines; a reversed entry and its mirror net to zero. */
const ledgerReport = {
  object: `${NS}.line`,
  date: 'entry.date',
  filter: [{ field: 'entry.status', op: 'in', value: ['posted', 'reversed'] }],
  sums: { debit: 'debit', credit: 'credit' },
  value: { add: ['debit'], subtract: ['credit'] },
};
const byGroup = (id: string, label: string, group: string, sign: 1 | -1 = 1): Props => ({
  id,
  kind: 'section',
  label,
  filter: [{ field: 'account.group', op: 'eq', value: group }],
  by: 'account',
  labelFields: ['code', 'name'],
  hideEmpty: true,
  ...(sign === -1 ? { sign } : {}),
});
const total = (id: string, label: string, of: [string, (1 | -1)?][]): Props => ({
  id,
  kind: 'total',
  label,
  of: of.map(([row, sign]) => ({ row, ...(sign === -1 ? { sign } : {}) })),
});

const reports: Entry[] = [
  define(
    `report:${NS}.trialBalance`,
    'report',
    statementReport({
      name: 'Trial balance',
      description: 'Every account’s balance on a date, on its debit or credit side. The two totals are equal when the books balance.',
      icon: 'scale',
      period: 'asOf',
      ...ledgerReport,
      columns: [
        { id: 'debit', label: 'Debit', show: 'positive' },
        { id: 'credit', label: 'Credit', show: 'negative' },
      ],
      elements: [
        { id: 'accounts', kind: 'section', label: 'Accounts', by: 'account', labelFields: ['code', 'name'], hideEmpty: true },
        total('total', 'Total', [['accounts']]),
      ],
    }),
  ),
  define(
    `report:${NS}.profitAndLoss`,
    'report',
    statementReport(
      {
        name: 'Profit and loss',
        description: 'Income and expenses over a period, against the period before.',
        icon: 'trending-up',
        period: 'range',
        ...ledgerReport,
        // Closing entries move the year's result into retained earnings; the year still shows it.
        filter: [...ledgerReport.filter, { field: 'entry.yearEnd', op: 'isNull' }],
        columns: [
          { id: 'current', label: 'This period', show: 'value' },
          { id: 'previous', label: 'Previous period', show: 'value', when: 'previous' },
        ],
        elements: [
          byGroup('revenue', 'Revenue', 'revenue', -1),
          byGroup('costOfSales', 'Cost of sales', 'costOfSales'),
          total('grossProfit', 'Gross profit', [['revenue'], ['costOfSales', -1]]),
          byGroup('operatingExpenses', 'Operating expenses', 'operatingExpense'),
          total('operatingProfit', 'Operating profit', [['grossProfit'], ['operatingExpenses', -1]]),
          byGroup('otherIncome', 'Other income', 'otherIncome', -1),
          byGroup('otherExpenses', 'Other expenses', 'otherExpense'),
          total('netProfit', 'Net profit', [['operatingProfit'], ['otherIncome'], ['otherExpenses', -1]]),
        ],
      },
      profitAndLossExtras,
    ),
  ),
  define(
    `report:${NS}.balanceSheet`,
    'report',
    statementReport(
      {
        name: 'Balance sheet',
        description: 'What the business owns and owes on a date, against a year earlier. Assets equal liabilities plus equity.',
        icon: 'landmark',
        period: 'asOf',
        ...ledgerReport,
        columns: [
          { id: 'current', label: 'On this date', show: 'value' },
          { id: 'previous', label: 'A year earlier', show: 'value', when: 'previous' },
        ],
        elements: [
          { id: 'assetsHeading', kind: 'heading', label: 'Assets' },
          byGroup('bankAndCash', 'Bank and cash', 'bankAndCash'),
          byGroup('receivables', 'Receivables', 'receivable'),
          byGroup('inventory', 'Inventory', 'inventory'),
          byGroup('currentAssets', 'Other current assets', 'currentAsset'),
          byGroup('fixedAssets', 'Fixed assets', 'fixedAsset'),
          byGroup('otherAssets', 'Other non-current assets', 'otherAsset'),
          total('totalAssets', 'Total assets', [
            ['bankAndCash'],
            ['receivables'],
            ['inventory'],
            ['currentAssets'],
            ['fixedAssets'],
            ['otherAssets'],
          ]),
          { id: 'liabilitiesHeading', kind: 'heading', label: 'Liabilities' },
          byGroup('payables', 'Payables', 'payable', -1),
          byGroup('taxes', 'Taxes', 'tax', -1),
          byGroup('currentLiabilities', 'Other current liabilities', 'currentLiability', -1),
          byGroup('nonCurrentLiabilities', 'Non-current liabilities', 'nonCurrentLiability', -1),
          total('totalLiabilities', 'Total liabilities', [['payables'], ['taxes'], ['currentLiabilities'], ['nonCurrentLiabilities']]),
          { id: 'equityHeading', kind: 'heading', label: 'Equity' },
          byGroup('equity', 'Owner’s equity', 'equity', -1),
          byGroup('retainedEarnings', 'Retained earnings', 'retainedEarnings', -1),
          {
            id: 'earnings',
            kind: 'section',
            label: 'Earnings not yet closed',
            filter: [{ field: 'account.type', op: 'in', value: ['income', 'expense'] }],
            sign: -1,
          },
          total('totalEquity', 'Total equity', [['equity'], ['retainedEarnings'], ['earnings']]),
          total('liabilitiesAndEquity', 'Total liabilities and equity', [['totalLiabilities'], ['totalEquity']]),
        ],
      },
      balanceSheetExtras,
    ),
  ),
];

/**
 * Settings a workspace changes in Settings > Modules > Accounting (ADR 0025). Numbers take their
 * pattern from here; documents without terms take the default terms.
 */
const settings: Entry = define('settings:accounting', 'settings', {
  label: 'Accounting',
  description: 'Numbering and default terms.',
  elements: [
    {
      id: 'invoiceNumbering',
      label: 'Invoice numbers',
      group: 'Numbering',
      type: 'pattern',
      default: 'INV-{YYYY}-{####}',
    },
    { id: 'billNumbering', label: 'Bill numbers', group: 'Numbering', type: 'pattern', default: 'BILL-{YYYY}-{####}' },
    { id: 'paymentNumbering', label: 'Payment numbers', group: 'Numbering', type: 'pattern', default: 'PAY-{YYYY}-{####}' },
    {
      id: 'entryNumbering',
      label: 'Journal entry numbers',
      group: 'Numbering',
      type: 'pattern',
      default: '{journalCode}-{YYYY}-{####}',
    },
    {
      id: 'defaultTerms',
      label: 'Default payment terms (days)',
      group: 'Defaults',
      type: 'number',
      default: '30',
    },
  ],
});

export default defineModule({
  manifest: {
    key: 'accounting',
    name: 'Accounting',
    version: '0.7.0',
    tier: 'official',
    description:
      'Double-entry bookkeeping: chart of accounts, journals, posted entries that never change, fiscal periods, statements, invoices, bills, payments, aging, bank reconciliation, revaluation of foreign balances and year-end close.',
    summary: 'Books, invoices, bills and bank',
    icon: 'ledger',
    accent: '#0f766e',
    publisher: 'EpochWeave',
  },
  layer: [
    settings,
    ...accounts,
    ...journals,
    ...periods,
    ...entries,
    ...workflows,
    ...pages,
    ...reports,
    ...receivables,
    ...bank,
    ...close,
    ...revaluation,
    overview,
  ],
});
