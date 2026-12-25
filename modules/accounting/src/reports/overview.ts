import { expensesByAccount, formula, LINE, monthlyResult, on, POSTED, salesByCustomer } from './datasets';
import { define, type Entry, NS } from '../shared/build';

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
      fields: ['number', 'contact', 'date', 'amount'],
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
