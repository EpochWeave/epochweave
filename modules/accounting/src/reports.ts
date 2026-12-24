import { define, NS, type Entry, type Props } from './build';

/**
 * The figures and charts around Accounting's statements (ADR 0024): datasets over posted ledger
 * lines, invoices, bills and payments, and the blocks that show them. All data; the platform's
 * report runner and blocks do the rest.
 */

const LINE = `${NS}.line`;
const POSTED = { field: 'entry.status', op: 'in', value: ['posted', 'reversed'] };
/** Closing entries move a year's result to retained earnings; the year's own figures leave them out. */
const NOT_CLOSING = { field: 'entry.yearEnd', op: 'isNull' };
const on = (field: string, value: string) => ({ field, op: 'eq', value });
const sum = (id: string, label: string, field: string, filter: Props[]): Props => ({ id, label, op: 'sum', field, filter });
const formula = (id: string, label: string, f: string, format?: 'money' | 'percent' | 'number'): Props => ({
  id,
  label,
  formula: f,
  ...(format !== undefined ? { format } : {}),
});

/** Income and expenses by month, with revenue, gross margin and net profit worked out per month. */
export const monthlyResult: Props = {
  kind: 'groups',
  object: LINE,
  date: 'entry.date',
  filter: [POSTED, NOT_CLOSING],
  dimensions: [{ id: 'month', label: 'Month', field: 'entry.date', bucket: 'month' }],
  measures: [
    sum('revenueCredit', 'Revenue credits', 'credit', [on('account.group', 'revenue')]),
    sum('revenueDebit', 'Revenue debits', 'debit', [on('account.group', 'revenue')]),
    sum('costDebit', 'Cost of sales debits', 'debit', [on('account.group', 'costOfSales')]),
    sum('costCredit', 'Cost of sales credits', 'credit', [on('account.group', 'costOfSales')]),
    sum('incomeCredit', 'Income credits', 'credit', [on('account.type', 'income')]),
    sum('incomeDebit', 'Income debits', 'debit', [on('account.type', 'income')]),
    sum('expenseDebit', 'Expense debits', 'debit', [on('account.type', 'expense')]),
    sum('expenseCredit', 'Expense credits', 'credit', [on('account.type', 'expense')]),
  ],
  formulas: [
    formula('revenue', 'Revenue', 'revenueCredit - revenueDebit'),
    formula('costOfSales', 'Cost of sales', 'costDebit - costCredit'),
    formula('income', 'Income', 'incomeCredit - incomeDebit'),
    formula('expenses', 'Expenses', 'expenseDebit - expenseCredit'),
    formula('netProfit', 'Net profit', 'income - expenses'),
    formula(
      'grossMargin',
      'Gross margin',
      'IF(AMOUNT(revenue) = 0, 0, (AMOUNT(revenue) - AMOUNT(costOfSales)) / AMOUNT(revenue) * 100)',
      'percent',
    ),
  ],
};

/** Expenses per account, the largest six and the rest as Other. */
export const expensesByAccount: Props = {
  kind: 'groups',
  object: LINE,
  date: 'entry.date',
  filter: [POSTED, NOT_CLOSING, on('account.type', 'expense')],
  dimensions: [{ id: 'account', label: 'Account', field: 'account', labelFields: ['name'] }],
  measures: [
    { id: 'debit', label: 'Debits', op: 'sum', field: 'debit' },
    { id: 'credit', label: 'Credits', op: 'sum', field: 'credit' },
  ],
  formulas: [formula('spent', 'Spent', 'debit - credit')],
  sort: { by: 'spent', direction: 'desc' },
  top: 6,
  other: true,
};

/** Invoiced sales per customer (issued and paid invoices, before tax), the top five and Other. */
export const salesByCustomer: Props = {
  kind: 'groups',
  object: `${NS}.invoice`,
  date: 'date',
  filter: [{ field: 'status', op: 'in', value: ['issued', 'paid'] }],
  dimensions: [{ id: 'customer', label: 'Customer', field: 'customer', labelFields: ['name'] }],
  measures: [
    { id: 'sales', label: 'Invoiced', op: 'sum', field: 'subtotal' },
    { id: 'invoices', label: 'Invoices', op: 'count' },
  ],
  sort: { by: 'sales', direction: 'desc' },
  top: 5,
  other: true,
};

/** What the business owns and owes on a date: assets, liabilities, cash and what is left (equity). */
export const position: Props = {
  kind: 'groups',
  object: LINE,
  date: 'entry.date',
  filter: [POSTED],
  measures: [
    sum('assetDebit', 'Asset debits', 'debit', [on('account.type', 'asset')]),
    sum('assetCredit', 'Asset credits', 'credit', [on('account.type', 'asset')]),
    sum('liabilityCredit', 'Liability credits', 'credit', [on('account.type', 'liability')]),
    sum('liabilityDebit', 'Liability debits', 'debit', [on('account.type', 'liability')]),
    sum('cashDebit', 'Cash debits', 'debit', [on('account.group', 'bankAndCash')]),
    sum('cashCredit', 'Cash credits', 'credit', [on('account.group', 'bankAndCash')]),
  ],
  formulas: [
    formula('assets', 'Total assets', 'assetDebit - assetCredit'),
    formula('liabilities', 'Total liabilities', 'liabilityCredit - liabilityDebit'),
    formula('cash', 'Bank and cash', 'cashDebit - cashCredit'),
    formula('equity', 'Equity', 'assets - liabilities'),
  ],
};

/** Assets by report group (bank and cash, receivables, fixed assets…). */
export const assetsByGroup: Props = {
  kind: 'groups',
  object: LINE,
  date: 'entry.date',
  filter: [POSTED, on('account.type', 'asset')],
  dimensions: [{ id: 'group', label: 'Group', field: 'account.group' }],
  measures: [
    { id: 'debit', label: 'Debits', op: 'sum', field: 'debit' },
    { id: 'credit', label: 'Credits', op: 'sum', field: 'credit' },
  ],
  formulas: [formula('balance', 'Balance', 'debit - credit')],
  sort: { by: 'balance', direction: 'desc' },
};

/** Profit and loss: four figures, the year by month, revenue to net profit, where money went, who bought. */
export const profitAndLossExtras = {
  defaultPeriod: 'thisYear',
  compare: 'previous',
  datasets: { monthly: monthlyResult, expenses: expensesByAccount, customers: salesByCustomer },
  blocks: [
    { id: 'revenue', kind: 'kpi', dataset: 'monthly', measures: ['revenue'], width: 3, options: { trend: true } },
    { id: 'grossMargin', kind: 'kpi', dataset: 'monthly', measures: ['grossMargin'], width: 3 },
    { id: 'expenses', kind: 'kpi', dataset: 'monthly', measures: ['expenses'], width: 3, options: { trend: true, lowerIsBetter: true } },
    { id: 'netProfit', kind: 'kpi', dataset: 'monthly', measures: ['netProfit'], width: 3, options: { trend: true } },
    {
      id: 'byMonth',
      kind: 'combo',
      title: 'Income and expenses by month',
      dataset: 'monthly',
      measures: ['income', 'expenses', 'netProfit'],
      width: 8,
      options: { lines: ['netProfit'] },
    },
    {
      id: 'toNet',
      kind: 'waterfall',
      title: 'From revenue to net profit',
      dataset: 'statement',
      width: 4,
      options: {
        steps: [
          { label: 'Revenue', row: 'revenue' },
          { label: 'Cost of sales', row: 'costOfSales', sign: -1 },
          { label: 'Gross profit', total: true },
          { label: 'Operating costs', row: 'operatingExpenses', sign: -1 },
          { label: 'Other income', row: 'otherIncome' },
          { label: 'Other costs', row: 'otherExpenses', sign: -1 },
          { label: 'Net profit', total: true },
        ],
      },
    },
    { id: 'whereMoneyWent', kind: 'donut', title: 'Where the money went', dataset: 'expenses', measures: ['spent'], width: 6 },
    {
      id: 'topCustomers',
      kind: 'bar',
      title: 'Top customers',
      dataset: 'customers',
      measures: ['sales'],
      width: 6,
      options: { horizontal: true },
    },
  ],
};

/** Balance sheet: what the business owns, owes and is worth, and what its assets are. */
export const balanceSheetExtras = {
  compare: 'previous',
  datasets: { position, assets: assetsByGroup },
  blocks: [
    { id: 'assets', kind: 'kpi', dataset: 'position', measures: ['assets'], width: 3 },
    { id: 'liabilities', kind: 'kpi', dataset: 'position', measures: ['liabilities'], width: 3, options: { lowerIsBetter: true } },
    { id: 'equity', kind: 'kpi', dataset: 'position', measures: ['equity'], width: 3 },
    { id: 'cash', kind: 'kpi', dataset: 'position', measures: ['cash'], width: 3 },
    { id: 'ownedBy', kind: 'donut', title: 'What the business owns', dataset: 'assets', measures: ['balance'], width: 6 },
    { id: 'ownedTable', kind: 'table', title: 'Assets by group', dataset: 'assets', measures: ['balance'], width: 6 },
  ],
};

/** Aging around an invoice or bill: open and overdue figures, the largest balances, the overdue list. */
export function agingExtras(
  doc: 'invoice' | 'bill',
  party: 'customer' | 'supplier',
  open: string,
): {
  datasets: Props;
  blocks: Props[];
} {
  const object = `${NS}.${doc}`;
  const openOnly = { field: 'status', op: 'eq', value: open };
  const overdue = { field: 'dueDate', op: 'lt', value: { days: 0 } };
  const who = party === 'customer' ? 'Customer' : 'Supplier';
  return {
    datasets: {
      totals: {
        kind: 'groups',
        object,
        date: 'date',
        filter: [openOnly],
        measures: [
          { id: 'open', label: doc === 'invoice' ? 'Still to receive' : 'Still to pay', op: 'sum', field: 'balance' },
          { id: 'overdue', label: 'Past due', op: 'sum', field: 'balance', filter: [overdue] },
          { id: 'count', label: doc === 'invoice' ? 'Open invoices' : 'Open bills', op: 'count' },
          { id: 'parties', label: `${who}s`, op: 'countDistinct', field: party },
        ],
        formulas: [formula('overdueShare', 'Share past due', 'IF(AMOUNT(open) = 0, 0, AMOUNT(overdue) / AMOUNT(open) * 100)', 'percent')],
      },
      largest: {
        kind: 'groups',
        object,
        date: 'date',
        filter: [openOnly],
        dimensions: [{ id: party, label: who, field: party, labelFields: ['name'] }],
        measures: [{ id: 'balance', label: 'Balance', op: 'sum', field: 'balance' }],
        sort: { by: 'balance', direction: 'desc' },
        top: 5,
        other: true,
      },
      overdueList: {
        kind: 'records',
        object,
        date: 'date',
        filter: [openOnly, overdue],
        fields: ['number', party, 'dueDate', 'balance'],
        sort: { field: 'dueDate', direction: 'asc' },
        limit: 10,
      },
    },
    blocks: [
      { id: 'open', kind: 'kpi', dataset: 'totals', measures: ['open'], width: 3 },
      { id: 'overdue', kind: 'kpi', dataset: 'totals', measures: ['overdue'], width: 3 },
      {
        id: 'overdueShare',
        kind: 'progress',
        title: 'Share past due',
        dataset: 'totals',
        measures: ['overdueShare'],
        width: 3,
        options: { target: 100 },
      },
      { id: 'count', kind: 'kpi', dataset: 'totals', measures: ['count'], width: 3 },
      { id: 'largest', kind: 'bar', title: 'Largest balances', dataset: 'largest', width: 6, options: { horizontal: true } },
      { id: 'overdueList', kind: 'table', title: 'Past due, oldest first', dataset: 'overdueList', width: 6 },
    ],
  };
}

/** A finance overview: the period's result, cash, what is owed both ways, and how money moved. */
export const overview: Entry = define(`report:${NS}.overview`, 'report', {
  name: 'Finance overview',
  description: 'The period at a glance: income, expenses and profit by month, cash, and what is owed to and by the business.',
  icon: 'layout-dashboard',
  period: 'range',
  defaultPeriod: 'thisYear',
  compare: 'previous',
  datasets: {
    monthly: monthlyResult,
    expenses: expensesByAccount,
    customers: salesByCustomer,
    // Cash and what is owed are as they stand now, whatever the period.
    cash: {
      kind: 'groups',
      object: LINE,
      filter: [POSTED, on('account.group', 'bankAndCash')],
      measures: [
        { id: 'debit', label: 'Debits', op: 'sum', field: 'debit' },
        { id: 'credit', label: 'Credits', op: 'sum', field: 'credit' },
      ],
      formulas: [formula('cash', 'Bank and cash now', 'debit - credit')],
    },
    owed: {
      kind: 'groups',
      object: `${NS}.invoice`,
      filter: [{ field: 'status', op: 'eq', value: 'issued' }],
      measures: [{ id: 'receivable', label: 'Customers owe', op: 'sum', field: 'balance' }],
    },
    owing: {
      kind: 'groups',
      object: `${NS}.bill`,
      filter: [{ field: 'status', op: 'eq', value: 'approved' }],
      measures: [{ id: 'payable', label: 'Owed to suppliers', op: 'sum', field: 'balance' }],
    },
    payments: {
      kind: 'records',
      object: `${NS}.payment`,
      date: 'date',
      filter: [{ field: 'status', op: 'eq', value: 'posted' }],
      fields: ['number', 'contact', 'date', 'direction', 'amount'],
      sort: { field: 'date', direction: 'desc' },
      limit: 8,
    },
  },
  elements: [
    { id: 'netProfit', kind: 'kpi', dataset: 'monthly', measures: ['netProfit'], width: 3, position: 1, options: { trend: true } },
    { id: 'cash', kind: 'kpi', dataset: 'cash', measures: ['cash'], width: 3, position: 2 },
    { id: 'receivable', kind: 'kpi', dataset: 'owed', measures: ['receivable'], width: 3, position: 3 },
    { id: 'payable', kind: 'kpi', dataset: 'owing', measures: ['payable'], width: 3, position: 4, options: { lowerIsBetter: true } },
    {
      id: 'byMonth',
      kind: 'combo',
      title: 'Income, expenses and profit by month',
      dataset: 'monthly',
      measures: ['income', 'expenses', 'netProfit'],
      width: 8,
      position: 5,
      options: { lines: ['netProfit'] },
    },
    { id: 'whereMoneyWent', kind: 'donut', title: 'Where the money went', dataset: 'expenses', measures: ['spent'], width: 4, position: 6 },
    {
      id: 'topCustomers',
      kind: 'bar',
      title: 'Top customers',
      dataset: 'customers',
      measures: ['sales'],
      width: 6,
      position: 7,
      options: { horizontal: true },
    },
    { id: 'payments', kind: 'table', title: 'Latest payments', dataset: 'payments', width: 6, position: 8 },
  ],
});
