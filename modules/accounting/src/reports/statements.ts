import { balanceSheetExtras, profitAndLossExtras } from './datasets';
import { define, type Entry, NS, type Props, statementReport } from '../shared/build';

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

export const statements: Entry[] = [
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
