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

/**
 * The company currency is the workspace's base currency (ADR 0026): a model input the platform fills
 * from the setting. Models that read it add `settings: BASE`.
 */
export const baseCurrency = (): Props => ({ id: 'baseCurrency', kind: 'input', name: 'baseCurrency', type: 'text' });
export const BASE = { baseCurrency: 'workspace.baseCurrency' } as const;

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
 * A report around one statement (sections, lines per account, signed totals): the statement as a
 * dataset shown by a full-width statement block, after any figures and charts given in `extra`.
 * Comparison columns show while comparing.
 */
export const statementReport = (
  p: Props,
  extra: { datasets?: Props; blocks?: Props[]; defaultPeriod?: string; compare?: string } = {},
): Props => {
  const { name, description, icon, period, object, date, filter, sums, value, columns, elements } = p;
  const previous = Array.isArray(columns) && columns.some((c) => (c as Props)['when'] === 'previous');
  const blocks = extra.blocks ?? [];
  return {
    name,
    ...(description !== undefined ? { description } : {}),
    ...(icon !== undefined ? { icon } : {}),
    period,
    ...(extra.defaultPeriod !== undefined ? { defaultPeriod: extra.defaultPeriod } : {}),
    ...(extra.compare !== undefined ? { compare: extra.compare } : previous ? { compare: 'previous' } : {}),
    datasets: {
      ...(extra.datasets ?? {}),
      statement: { kind: 'statement', object, date, ...(filter !== undefined ? { filter } : {}), sums, value, columns, elements },
    },
    elements: [
      ...blocks.map((b, i) => ({ ...b, position: i + 1 })),
      { id: 'statement', kind: 'statement', dataset: 'statement', width: 12, position: blocks.length + 1 },
    ],
  };
};
