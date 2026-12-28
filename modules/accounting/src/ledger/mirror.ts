import { f, NS, type Props } from '../shared/build';

/**
 * Steps that finish the mirror of a posted entry (the step `mirror` made it as a draft): every line
 * again with debit and credit swapped, then post the mirror and mark the original reversed.
 */
export const mirrorLines = (original: string): Props[] => [
  {
    id: 'lines',
    type: 'recordFind',
    object: `${NS}.line`,
    filter: [{ field: 'entry', op: 'eq', value: f(original) }],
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
  { id: 'markReversed', type: 'recordTransition', object: `${NS}.entry`, record: f(original), event: 'reverse' },
];
