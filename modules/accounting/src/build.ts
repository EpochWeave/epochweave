import type { LayerEntry } from '@ew/sdk';

/** Builders for the module's metadata: every component is plain data. */
export const NS = 'accounting';
export type Props = Record<string, unknown>;
export type Entry = LayerEntry & { op: 'define' };
type Kind = Entry['type'];

export const define = (id: string, type: Kind, props: Props): Entry => ({ op: 'define', id, type, props });
export const object = (key: string, singular: string, plural: string, extra: Props = {}): Entry =>
  define(`object:${NS}.${key}`, 'object', { key: `${NS}.${key}`, labelSingular: singular, labelPlural: plural, ...extra });
export const field = (obj: string, key: string, fieldType: string, label: string, extra: Props = {}): Entry =>
  define(`field:${NS}.${obj}.${key}`, 'field', { object: `${NS}.${obj}`, key, type: fieldType, label, ...extra });
export const options = (...pairs: [string, string, string?][]): { options: Props[] } => ({
  options: pairs.map(([id, label, color]) => ({ id, label, ...(color !== undefined ? { color } : {}) })),
});
/** A formula inside a workflow step's values. */
export const f = (formula: string): { $formula: string } => ({ $formula: formula });

/** Who may post, reverse and close periods. A workspace adds the Accountant role in Settings > Roles. */
export const ACCOUNTANTS = ['owner', 'admin', 'accountant'];

/** The company currency, as a model parameter a workspace sets once. */
export const baseCurrency = (from = '2000-01-01'): Props => ({
  id: 'baseCurrency',
  kind: 'parameter',
  name: 'baseCurrency',
  type: 'text',
  versions: [{ from, value: 'KES' }],
});

/**
 * A workflow's steps run only when `when` holds (the record is in the state the steps expect);
 * otherwise the run fails at once with the move's own message, before anything is posted.
 */
export const onlyWhen = (id: string, when: string, steps: Props[], refuse: { object: string; event: string }): Props => ({
  id,
  type: 'branch',
  branches: [{ when, steps }],
  otherwise: [{ id: `${id}Refused`, type: 'recordTransition', object: refuse.object, record: f('record.id'), event: refuse.event }],
});

/** Drafts a failed run left linked to a document are deleted before posting again. */
export const clearDrafts = (id: string, link: string): Props[] => [
  {
    id: `${id}Found`,
    type: 'recordFind',
    object: `${NS}.entry`,
    filter: [
      { field: link, op: 'eq', value: f('record.id') },
      { field: 'status', op: 'eq', value: 'draft' },
    ],
    limit: 10,
  },
  {
    id: `${id}Each`,
    type: 'iterator',
    over: f(`${id}Found`),
    steps: [
      {
        id: `${id}Delete`,
        type: 'command',
        command: 'records.delete',
        input: { object: `${NS}.entry`, id: f('item.id'), version: f('item.version') },
      },
    ],
  },
];

/**
 * A report that is one statement (sections, lines per account, signed totals): the statement as
 * its dataset, shown by one statement block. Comparison columns show while comparing.
 */
export const statementReport = (p: Props): Props => {
  const { name, description, icon, period, object, date, filter, sums, value, columns, elements } = p;
  const previous = Array.isArray(columns) && columns.some((c) => (c as Props)['when'] === 'previous');
  return {
    name,
    ...(description !== undefined ? { description } : {}),
    ...(icon !== undefined ? { icon } : {}),
    period,
    ...(previous ? { compare: 'previous' } : {}),
    datasets: {
      statement: { kind: 'statement', object, date, ...(filter !== undefined ? { filter } : {}), sums, value, columns, elements },
    },
    elements: [{ id: 'statement', kind: 'statement', dataset: 'statement', width: 12 }],
  };
};
