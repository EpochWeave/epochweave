import type { ObjectModel, RecordJson } from '@ew/platform/data';
import type { FieldProps } from '@ew/shared/contracts';

/** Field types a row of a file can name its record by. */
const NAMES = new Set(['text', 'email', 'phone', 'url', 'integer']);

/** Fields whose value can say which record a row is about. */
export const canMatch = (f: Pick<FieldProps, 'type'>): boolean => NAMES.has(f.type);

/** A value as rows are matched by it: spaces around and capitals do not matter, and a phone number is its digits. */
export function matchKey(f: Pick<FieldProps, 'type'>, value: unknown): string {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (f.type === 'phone') return text.replace(/\D/g, '');
  return f.type === 'integer' ? text.replace(/,/g, '') : text.toLowerCase();
}

/** The same value, however it is written: 1200 and "1200.00", or an amount in the same currency. */
function same(f: Pick<FieldProps, 'type'>, a: unknown, b: unknown): boolean {
  const none = (v: unknown): boolean => v === null || v === undefined || v === '';
  if (none(a) || none(b)) return none(a) && none(b);
  if (f.type === 'integer' || f.type === 'decimal') return Number(a) === Number(b);
  if (f.type === 'money') {
    const money = (v: unknown): readonly [number, unknown] => {
      const m = v as { amount?: unknown; currency?: unknown };
      return [Number(m.amount), m.currency];
    };
    const [x, y] = [money(a), money(b)];
    return x[0] === y[0] && x[1] === y[1];
  }
  if (f.type === 'datetime') return Date.parse(String(a)) === Date.parse(String(b));
  if (f.type === 'multiSelect') return JSON.stringify([...(a as string[])].sort()) === JSON.stringify([...(b as string[])].sort());
  return JSON.stringify(a) === JSON.stringify(b);
}

/** What a row changes on its record; what it repeats is left out. */
export function changesOf(m: ObjectModel, record: RecordJson, row: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).filter(([key, value]) => {
      const f = m.fields.find((x) => x.key === key);
      return f !== undefined && !same(f, record.values[key], value);
    }),
  );
}

/** One value a row changes, to look over before anything is saved. */
export interface ChangeShown {
  readonly row: number;
  readonly title: string;
  readonly field: string;
  readonly from: unknown;
  readonly to: unknown;
}

export function shownChanges(m: ObjectModel, row: number, record: RecordJson, changes: Readonly<Record<string, unknown>>): ChangeShown[] {
  const title = record.values[m.object.titleField ?? ''];
  return Object.entries(changes).map(([field, to]) => ({
    row,
    title: typeof title === 'string' ? title : '',
    field,
    from: record.values[field] ?? null,
    to: to ?? null,
  }));
}
