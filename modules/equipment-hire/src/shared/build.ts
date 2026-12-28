import type { LayerEntry } from '@ew/sdk';

/** Builders for the module's metadata: every component is plain data. */
export const NS = 'equipmenthire';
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

/** Every amount is in shillings. */
export const KES = { currency: 'KES' } as const;
/** An input of a model. */
export const input = (name: string, type: unknown): Props => ({ id: name, kind: 'input', name, type });
/** A value a model works out, for the field of the same name. */
export const value = (name: string, formula: string): Props => ({ id: name, kind: 'value', name, formula });
/** What must hold, and what people read when it does not. */
export const check = (name: string, formula: string, message: string): Props => ({ id: name, kind: 'check', name, formula, message });
/** A field on a record page, in a section. */
export const shown = (section: string, ...fields: string[]): Props[] =>
  fields.map((key) => ({ id: key, kind: 'field', parent: section, field: key }));
/** The last tab of every record page. */
export const history: Props[] = [
  { id: 'historyTab', kind: 'tab', label: 'History' },
  { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
];
