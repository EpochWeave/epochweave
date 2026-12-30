import type { FieldProps } from '@ew/shared/contracts';
import { DomainError, isUuid } from '@ew/shared/utils';
import type { ColumnSpec } from './storage';

/**
 * Record values at the boundary use the same JSON conventions as the logic engine: numbers as
 * exact decimal strings, money as {amount, currency}, dates as "YYYY-MM-DD".
 */
export type FieldValue = null | string | boolean | string[] | { amount: string; currency: string } | Record<string, unknown> | unknown[];

const DECIMAL = /^-?\d{1,30}(\.\d{1,18})?$/;
const INTEGER = /^-?\d{1,18}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

function validDate(s: string): boolean {
  if (!DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Validate one field's input and turn it into column values. Returns an error message or the values. */
export function encodeField(f: FieldProps, col: ColumnSpec, v: unknown): { error: string } | { columns: Record<string, unknown> } {
  const one = (x: unknown): { columns: Record<string, unknown> } => ({ columns: { [col.column]: x } });
  if (v === null || v === undefined) {
    // Its number comes with the save itself, or later with a stage.
    if (f.required === true && f.sequence === undefined) return { error: 'is required' };
    return { columns: { [col.column]: null, ...(col.companion ? { [col.companion.column]: null } : {}) } };
  }
  const text = (max = f.maxLength ?? 10_000): { error: string } | { columns: Record<string, unknown> } =>
    typeof v === 'string' && v.length <= max ? one(v) : { error: `must be text of at most ${max} characters` };
  switch (f.type) {
    case 'text':
      return text(f.maxLength ?? 1_000);
    case 'longText':
      return text(f.maxLength ?? 100_000);
    case 'phone':
      return typeof v === 'string' && /^\+?[0-9 ()-]{3,30}$/.test(v) ? one(v) : { error: 'must be a phone number' };
    case 'email':
      return typeof v === 'string' && EMAIL.test(v) ? one(v.trim()) : { error: 'must be an email address' };
    case 'url': {
      if (typeof v !== 'string') return { error: 'must be a web address' };
      try {
        const u = new URL(v);
        return u.protocol === 'https:' || u.protocol === 'http:' ? one(v) : { error: 'must be an http or https address' };
      } catch {
        return { error: 'must be a web address' };
      }
    }
    case 'integer':
      return (typeof v === 'string' && INTEGER.test(v)) || (typeof v === 'number' && Number.isSafeInteger(v))
        ? one(String(v))
        : { error: 'must be a whole number' };
    case 'decimal':
      return typeof v === 'string' && DECIMAL.test(v) ? one(v) : { error: 'must be a decimal number written as text, e.g. "12.50"' };
    case 'money': {
      if (typeof v !== 'object' || Array.isArray(v)) return { error: 'must be money: {"amount": "12.50", "currency": "KES"}' };
      const m = v as Record<string, unknown>;
      const amount = m['amount'];
      const currency = m['currency'];
      if (typeof amount !== 'string' || !DECIMAL.test(amount)) return { error: 'amount must be a decimal number written as text' };
      if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return { error: 'currency must be a three-letter code' };
      if (f.currency !== undefined && f.currency !== currency) return { error: `must be in ${f.currency}` };
      return { columns: { [col.column]: amount, ...(col.companion ? { [col.companion.column]: currency } : {}) } };
    }
    case 'boolean':
      return typeof v === 'boolean' ? one(v) : { error: 'must be true or false' };
    case 'date':
      return typeof v === 'string' && validDate(v) ? one(v) : { error: 'must be a date YYYY-MM-DD' };
    case 'datetime':
      return typeof v === 'string' && !Number.isNaN(Date.parse(v)) && /T/.test(v)
        ? one(new Date(v).toISOString())
        : { error: 'must be an ISO date and time' };
    case 'select':
    case 'status': {
      const ids = (f.options ?? []).map((o) => o.id);
      if (typeof v !== 'string') return { error: 'must be one of the options' };
      return f.type === 'status' || ids.includes(v) ? one(v) : { error: `must be one of ${ids.join(', ')}` };
    }
    case 'multiSelect': {
      const ids = (f.options ?? []).map((o) => o.id);
      return Array.isArray(v) && v.every((x) => typeof x === 'string' && ids.includes(x)) && new Set(v).size === v.length
        ? one(v)
        : { error: `must be a list of distinct options from ${ids.join(', ')}` };
    }
    case 'relation':
      return typeof v === 'string' && isUuid(v) ? one(v) : { error: 'must be the id of a record' };
    case 'person':
      return typeof v === 'string' && isUuid(v) ? one(v) : { error: 'must be someone of this workspace' };
    case 'file':
    case 'image':
      // The files service has checked the list and written it (ADR 0046).
      return Array.isArray(v) && v.length > 0 ? one(JSON.stringify(v)) : { error: 'must be a list of uploaded files' };
    case 'json':
      return JSON.stringify(v).length <= 1_000_000 ? one(JSON.stringify(v)) : { error: 'is too large' };
  }
}

/** Validate a whole input against the object's fields; unknown keys and invalid values fail together. */
export function encodeValues(
  fields: readonly FieldProps[],
  columns: readonly ColumnSpec[],
  input: Record<string, unknown>,
  partial: boolean,
): Record<string, unknown> {
  const errors: Record<string, string> = {};
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(input)) {
    if (!fields.some((f) => f.key === key)) errors[key] = 'is not a field of this object';
  }
  for (const f of fields) {
    if (f.readOnly === true && hasKey(input, f.key)) {
      errors[f.key] = 'is read-only';
      continue;
    }
    if (partial && !hasKey(input, f.key)) continue;
    const col = columns.find((c) => c.field === f.key);
    if (!col) continue;
    const r = encodeField(f, col, input[f.key]);
    if ('error' in r) errors[f.key] = r.error;
    else Object.assign(out, r.columns);
  }
  if (Object.keys(errors).length > 0) {
    throw new DomainError(
      'VALIDATION_FAILED',
      Object.entries(errors)
        .map(([k, m]) => `${fields.find((f) => f.key === k)?.label ?? `"${k}"`} ${m}`)
        .join('; '),
      { fields: errors },
    );
  }
  return out;
}

function hasKey(o: Record<string, unknown>, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k);
}

function scalar(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'bigint' || typeof raw === 'boolean') return String(raw);
  if (raw instanceof Date) return raw.toISOString();
  return JSON.stringify(raw);
}

/** Turn a database row back into field values. */
export function decodeValues(
  fields: readonly FieldProps[],
  columns: readonly ColumnSpec[],
  row: Record<string, unknown>,
): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {};
  for (const f of fields) {
    const col = columns.find((c) => c.field === f.key);
    if (!col) continue;
    const raw = row[col.column];
    if (raw === null || raw === undefined) {
      out[f.key] = null;
      continue;
    }
    switch (f.type) {
      case 'money':
        out[f.key] = { amount: normalizeDecimal(scalar(raw)), currency: col.companion ? scalar(row[col.companion.column]) : '' };
        break;
      case 'decimal':
        out[f.key] = normalizeDecimal(scalar(raw));
        break;
      case 'integer':
        out[f.key] = scalar(raw);
        break;
      case 'date':
        out[f.key] = scalar(raw).slice(0, 10);
        break;
      case 'datetime':
        out[f.key] = new Date(scalar(raw)).toISOString();
        break;
      case 'json':
        out[f.key] = raw as Record<string, unknown>;
        break;
      default:
        out[f.key] = raw as FieldValue;
    }
  }
  return out;
}

/** "12.500" -> "12.5", "3.0" -> "3": the canonical form the logic engine uses. */
export function normalizeDecimal(s: string): string {
  if (!s.includes('.')) return s;
  const t = s.replace(/0+$/, '').replace(/\.$/, '');
  return t === '-0' ? '0' : t;
}
