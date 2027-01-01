import { define, type Entry, field, NS, object, options } from '../shared/build';

/** The chart of accounts: types, report groups, roles the module relies on, and its pages. */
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

export const accounts: Entry[] = [
  object('account', 'Account', 'Accounts', {
    sidebar: { group: 'Ledger', position: 2 },
    titleField: 'name',
    icon: 'book',
    layout: `layout:${NS}.account`,
  }),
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

export const accountLayout: Entry[] = [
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
];

export const accountViews: Entry[] = [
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
