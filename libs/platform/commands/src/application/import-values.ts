import { isFileField } from '@ew/platform/files';
import type { FieldProps } from '@ew/shared/contracts';

/** How dates are written in the file: day first, month first, or year first. */
export type DateFormat = 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY';

export interface ImportOptions {
  readonly dateFormat?: DateFormat;
  /** For money columns that hold only a number. */
  readonly currency?: string;
}

const pad = (n: string): string => n.padStart(2, '0');

/** A date as "YYYY-MM-DD" from how the file writes it, or undefined when it is not a real day. */
export function importDate(text: string, format: DateFormat = 'YYYY-MM-DD'): string | undefined {
  const t = text.trim();
  let y: string | undefined;
  let m: string | undefined;
  let d: string | undefined;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(t);
  if (iso) [, y, m, d] = iso;
  else {
    const parts = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
    if (!parts) return undefined;
    if (format === 'MM/DD/YYYY') [, m, d, y] = parts;
    else [, d, m, y] = parts;
  }
  if (y === undefined || m === undefined || d === undefined) return undefined;
  const day = `${y}-${pad(m)}-${pad(d)}`;
  const check = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== day ? undefined : day;
}

/** A number as exact decimal text: "1,250.50", "(300)", "-12" and " 7 " are understood. */
export function importNumber(text: string): string | undefined {
  let t = text.trim().replace(/[\s,]/g, '');
  let negative = false;
  if (/^\(.*\)$/.test(t)) {
    negative = true;
    t = t.slice(1, -1);
  }
  if (t.startsWith('-')) {
    negative = !negative;
    t = t.slice(1);
  } else if (t.startsWith('+')) t = t.slice(1);
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined;
  const clean = t.replace(/^0+(?=\d)/, '');
  return negative && /[1-9]/.test(clean) ? `-${clean}` : clean;
}

/** A choice by its id or its label. */
const optionOf = (f: FieldProps, text: string): { readonly id: string } | undefined =>
  (f.options ?? []).find((o) => o.id === text || o.label.toLowerCase() === text.toLowerCase());

/** Several choices in one cell, with commas or semicolons between them. A label may hold a comma itself, so the longest match wins. */
function optionsOf(f: FieldProps, text: string): { ids: string[]; unknown: string[] } {
  const pieces = text.split(/([,;])/);
  const ids = new Set<string>();
  const unknown: string[] = [];
  for (let from = 0; from < pieces.length;) {
    let to = pieces.length;
    let found: { readonly id: string } | undefined;
    for (; to > from && !found; to -= 2) found = optionOf(f, pieces.slice(from, to).join('').trim());
    if (found) ids.add(found.id);
    else {
      const word = (pieces[from] ?? '').trim();
      if (word !== '') unknown.push(word);
    }
    // The search stepped once past its match, and a separator follows it.
    from = found ? to + 3 : from + 2;
  }
  return { ids: [...ids], unknown };
}

/**
 * One row of an import, from text to field values: empty cells are left out, and each value is read
 * as its field's type. Unknown columns are refused, so a mapping mistake is noticed.
 */
export function importRow(
  fields: readonly FieldProps[],
  row: Readonly<Record<string, unknown>>,
  options: ImportOptions = {},
): { values: Record<string, unknown>; errors: string[] } {
  const values: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const [key, raw] of Object.entries(row)) {
    const f = fields.find((x) => x.key === key);
    if (!f) {
      errors.push(`there is no field "${key}"`);
      continue;
    }
    if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) continue;
    if (isFileField(f)) {
      errors.push(`${f.label}: files cannot be imported; add them on the record`);
      continue;
    }
    if (typeof raw !== 'string') {
      values[key] = raw;
      continue;
    }
    const text = raw.trim();
    const bad = (what: string): void => {
      errors.push(`${f.label}: "${text}" is not ${what}`);
    };
    switch (f.type) {
      case 'integer': {
        const n = importNumber(text);
        if (n === undefined || n.includes('.')) bad('a whole number');
        else values[key] = n;
        break;
      }
      case 'decimal': {
        const n = importNumber(text);
        if (n === undefined) bad('a number');
        else values[key] = n;
        break;
      }
      case 'money': {
        // "KES 1,200.00", "1200 USD" or a bare number in the field's (or the import's) currency.
        const m = /^([A-Za-z]{3})?\s*([^A-Za-z]+?)\s*([A-Za-z]{3})?$/.exec(text);
        const amount = m?.[2] !== undefined ? importNumber(m[2]) : undefined;
        const currency = (m?.[1] ?? m?.[3] ?? f.currency ?? options.currency)?.toUpperCase();
        if (amount === undefined) bad('an amount');
        else if (currency === undefined) errors.push(`${f.label}: say which currency "${text}" is in`);
        else values[key] = { amount, currency };
        break;
      }
      case 'date': {
        const d = importDate(text, options.dateFormat);
        if (d === undefined) bad(`a date (${options.dateFormat ?? 'YYYY-MM-DD'})`);
        else values[key] = d;
        break;
      }
      case 'boolean': {
        const v = text.toLowerCase();
        if (['yes', 'y', 'true', '1'].includes(v)) values[key] = true;
        else if (['no', 'n', 'false', '0'].includes(v)) values[key] = false;
        else bad('yes or no');
        break;
      }
      case 'select': {
        const opt = optionOf(f, text);
        if (!opt) bad(`one of ${(f.options ?? []).map((o) => o.label).join(', ')}`);
        else values[key] = opt.id;
        break;
      }
      case 'multiSelect': {
        const { ids, unknown } = optionsOf(f, text);
        if (unknown.length > 0)
          errors.push(
            `${f.label}: ${unknown.map((w) => `"${w}"`).join(', ')} is not one of ${(f.options ?? []).map((o) => o.label).join(', ')}`,
          );
        else values[key] = ids;
        break;
      }
      default:
        values[key] = text;
    }
  }
  return { values, errors };
}
