import { formatDate, formatDateTime, formatMoney, formatNumber } from '@ew/ui/components';
import type { FieldProps } from '@ew/shared/contracts';
import { filesOf, type FilesDraft } from './files';

/** A record as the commands return it. */
export interface RecordJson {
  readonly id: string;
  readonly object: string;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly createdBy: { type: string; id: string };
  readonly updatedBy: { type: string; id: string };
  readonly values: Readonly<Record<string, unknown>>;
}

type Field = Pick<FieldProps, 'type' | 'options' | 'currency' | 'label' | 'required' | 'key'>;

export interface DisplayContext {
  readonly timeZone: string;
  readonly locale?: string;
  /** Names of related records, by id, when known. */
  readonly relationTitle?: (id: string) => string | undefined;
}

/** Any stored value as plain text: strings as they are, structures as JSON, nothing as "". */
export function asText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  return JSON.stringify(v);
}

const optionLabel = (f: Field, id: unknown): string => f.options?.find((o) => o.id === id)?.label ?? asText(id);

/** A value as text for lists and record pages. Empty values are "". */
export function displayValue(f: Field, v: unknown, ctx: DisplayContext): string {
  if (v === null || v === undefined || v === '') return '';
  switch (f.type) {
    case 'integer':
    case 'decimal':
      return formatNumber(asText(v), ctx.locale);
    case 'money':
      return typeof v === 'object' ? formatMoney(v as { amount: string; currency: string }, ctx.locale) : asText(v);
    case 'boolean':
      return v === true ? 'Yes' : 'No';
    case 'date':
      return formatDate(asText(v), ctx.locale);
    case 'datetime':
      return formatDateTime(asText(v), ctx.timeZone, ctx.locale);
    case 'select':
    case 'status':
      return optionLabel(f, v);
    case 'multiSelect':
      return Array.isArray(v) ? v.map((x) => optionLabel(f, x)).join(', ') : asText(v);
    case 'relation':
      return ctx.relationTitle?.(asText(v)) ?? asText(v);
    case 'json':
      return JSON.stringify(v);
    case 'file':
    case 'image':
      return filesOf(v)
        .map((x) => x.name)
        .join(', ');
    default:
      return asText(v);
  }
}

/** What a form control holds for a value: text for inputs, booleans for checkboxes, lists for multi-selects. */
export type Draft = string | boolean | string[] | { amount: string; currency: string } | FilesDraft;

const NO_FILES: FilesDraft = { files: [], waiting: 0 };

/** The files a control holds; none when it holds something else. */
export const filesDraft = (d: Draft): FilesDraft => (typeof d === 'object' && 'files' in d ? d : NO_FILES);

export function toDraft(f: Field, v: unknown): Draft {
  if (f.type === 'file' || f.type === 'image') return { files: filesOf(v), waiting: 0 };
  if (v === null || v === undefined) {
    if (f.type === 'boolean') return false;
    if (f.type === 'multiSelect') return [];
    if (f.type === 'money') return { amount: '', currency: f.currency ?? '' };
    return '';
  }
  switch (f.type) {
    case 'boolean':
      return v === true;
    case 'multiSelect':
      return Array.isArray(v) ? v.map(asText) : [];
    case 'money': {
      const m = v as { amount?: unknown; currency?: unknown };
      return { amount: asText(m.amount), currency: asText(m.currency ?? f.currency) };
    }
    case 'datetime': {
      // <input type="datetime-local"> holds wall time in the browser's zone, without the zone.
      const t = new Date(asText(v));
      if (Number.isNaN(t.getTime())) return '';
      const p = (n: number): string => String(n).padStart(2, '0');
      return `${String(t.getFullYear())}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}`;
    }
    case 'json':
      return JSON.stringify(v, null, 2);
    default:
      return asText(v);
  }
}

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string };

const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * A form value as the commands expect it, or a message saying what to change. The server checks
 * everything again; this only saves a round trip for plain typing mistakes.
 */
export function fromDraft(f: Field, d: Draft): Parsed {
  if (f.type === 'file' || f.type === 'image') {
    const { files, waiting } = filesDraft(d);
    if (waiting > 0) return { ok: false, error: 'Wait until every file has arrived, or take off the ones that did not' };
    if (files.length === 0 && f.required === true) return { ok: false, error: `Add ${f.label.toLowerCase()}` };
    return { ok: true, value: files.length > 0 ? files.map(({ id }) => ({ id })) : null };
  }
  const empty = d === '' || (Array.isArray(d) && d.length === 0) || (typeof d === 'object' && 'amount' in d && d.amount === '');
  if (empty)
    return f.required === true && f.type !== 'boolean' ? { ok: false, error: `Enter ${f.label.toLowerCase()}` } : { ok: true, value: null };
  switch (f.type) {
    case 'boolean':
      return { ok: true, value: d === true };
    case 'integer': {
      const s = asText(d).trim();
      return /^-?\d+$/.test(s) && Number.isSafeInteger(Number(s))
        ? { ok: true, value: Number(s) }
        : { ok: false, error: 'Enter a whole number' };
    }
    case 'decimal': {
      const s = asText(d).trim().replace(/,/g, '');
      return DECIMAL.test(s) ? { ok: true, value: s } : { ok: false, error: 'Enter a number, such as 12.50' };
    }
    case 'money': {
      const m = d as { amount: string; currency: string };
      const amount = m.amount.trim().replace(/,/g, '');
      const currency = (f.currency ?? m.currency).trim().toUpperCase();
      if (!DECIMAL.test(amount)) return { ok: false, error: 'Enter an amount, such as 1500.00' };
      if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: 'Enter a three-letter currency code, such as KES' };
      return { ok: true, value: { amount, currency } };
    }
    case 'multiSelect':
      return { ok: true, value: d };
    case 'datetime': {
      const t = new Date(asText(d));
      return Number.isNaN(t.getTime()) ? { ok: false, error: 'Enter a date and time' } : { ok: true, value: t.toISOString() };
    }
    case 'json':
      try {
        return { ok: true, value: JSON.parse(asText(d)) as unknown };
      } catch {
        return { ok: false, error: 'Enter valid JSON' };
      }
    default:
      return { ok: true, value: asText(d) };
  }
}

/**
 * The sum of amounts shown in a table column, exactly (decimal strings added as integers of the
 * smallest digit). Amounts in different currencies are kept apart. Display only: stored totals
 * come from calculation models.
 */
export function sumAmounts(values: readonly unknown[]): { amount: string; currency: string }[] {
  const by = new Map<string, { units: bigint; scale: number }>();
  for (const v of values) {
    if (typeof v !== 'object' || v === null) continue;
    const m = v as { amount?: unknown; currency?: unknown };
    if (typeof m.amount !== 'string' || typeof m.currency !== 'string' || !/^-?\d+(\.\d+)?$/.test(m.amount)) continue;
    const [whole = '0', frac = ''] = m.amount.replace('-', '').split('.');
    const neg = m.amount.startsWith('-');
    const cur = by.get(m.currency) ?? { units: 0n, scale: 0 };
    const scale = Math.max(cur.scale, frac.length);
    const units = BigInt(whole + frac.padEnd(scale, '0')) * (neg ? -1n : 1n);
    by.set(m.currency, { units: cur.units * 10n ** BigInt(scale - cur.scale) + units, scale });
  }
  return [...by].map(([currency, { units, scale }]) => {
    const neg = units < 0n;
    const digits = (neg ? -units : units).toString().padStart(scale + 1, '0');
    const amount = scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
    return { amount: `${neg ? '-' : ''}${amount}`, currency };
  });
}
