import { formula } from './datasets';
import { define, type Entry, NS, type Props, statementReport } from '../shared/build';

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

// ---------------------------------------------------------------------------------------------
// Aging
// ---------------------------------------------------------------------------------------------

export function aging(doc: 'invoice' | 'bill', party: 'customer' | 'supplier', open: string, name: string, icon: string): Entry {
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
