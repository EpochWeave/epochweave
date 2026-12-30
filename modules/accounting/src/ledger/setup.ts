import { TAX_CODES } from '../data/tax-codes';
import { BALANCE_SHEET, JOURNALS, PROFIT_AND_LOSS } from '../data/chart';
import { define, type Entry, f, NS, type Props } from '../shared/build';

/** Setup: the starter chart, journals and tax codes, created once as the workspace's own records. */
const literal = (rows: string[][], keys: string[]): string =>
  `[${rows.map((r) => `{${keys.map((k, i) => `${k}: ${JSON.stringify(r[i] ?? '')}`).join(', ')}}`).join(', ')}]`;

/** Starter tax codes, created by setup after the chart: edit their rates to your country's. */
const starterTaxCodes: Props[] = [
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
  ...TAX_CODES.map(([id, code, name, rate, use, found]) => ({
    id,
    type: 'recordCreate',
    object: `${NS}.taxCode`,
    values: { code, name, rate, use, account: f(`FIRST(${found}).id`), active: true },
  })),
];

export const setup: Entry[] = [
  define(`workflow:${NS}.setup`, 'workflow', {
    name: 'Set up accounting',
    description: 'Creates a starter chart of accounts and journals, once. They are yours to rename, extend or archive.',
    trigger: { type: 'manual', whileNone: `${NS}.account` },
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
