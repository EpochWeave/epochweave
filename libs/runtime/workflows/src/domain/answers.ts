import { FORM_FIELD_ENGINE_TYPE } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import type { WorkflowTask } from './run';

/** Values from outside a workflow, checked before formulas rely on them. */

const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * Make a code or extension step's result match the outputs it declared, so formulas can rely on
 * them: numbers become exact decimal text, missing outputs become null, anything else is an error.
 */
export function conform(
  raw: unknown,
  outputs: Readonly<Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE>>,
  path: string,
): Record<string, unknown> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    throw new DomainError('VALIDATION_FAILED', `${path} must return an object with ${Object.keys(outputs).join(', ')}`);
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const bad: string[] = [];
  const num = (v: unknown): string | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' && DECIMAL.test(v) ? v : undefined;
  for (const [k, t] of Object.entries(outputs)) {
    const v = r[k];
    if (v === undefined || v === null) {
      out[k] = null;
      continue;
    }
    let ok: unknown;
    if (t === 'text' && typeof v === 'string') ok = v;
    else if (t === 'bool' && typeof v === 'boolean') ok = v;
    else if (t === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ok = v;
    else if (t === 'number') ok = num(v);
    else if (t === 'money' && typeof v === 'object') {
      const m = v as { amount?: unknown; currency?: unknown };
      const amount = num(m.amount);
      if (amount !== undefined && typeof m.currency === 'string' && /^[A-Z]{3}$/.test(m.currency)) ok = { amount, currency: m.currency };
    }
    if (ok === undefined) bad.push(`${k} is not a ${t}`);
    else out[k] = ok;
  }
  if (bad.length > 0) throw new DomainError('VALIDATION_FAILED', `${path} returned ${bad.join(', ')}`);
  return out;
}

/** What a person filled in, checked against the form's fields. */
export function formValues(fields: NonNullable<WorkflowTask['fields']>, given: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const f of fields) {
    const v = given[f.key];
    if (v === undefined || v === null || v === '') {
      if (f.required) errors.push(`${f.label} is required`);
      out[f.key] = null;
      continue;
    }
    const ok =
      (f.type === 'text' && typeof v === 'string' && v.length <= 10_000) ||
      (f.type === 'number' && typeof v === 'string' && DECIMAL.test(v)) ||
      (f.type === 'bool' && typeof v === 'boolean') ||
      (f.type === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ||
      (f.type === 'money' &&
        typeof v === 'object' &&
        typeof (v as { amount?: unknown }).amount === 'string' &&
        DECIMAL.test((v as { amount: string }).amount) &&
        /^[A-Z]{3}$/.test(String((v as { currency?: unknown }).currency)));
    if (!ok) errors.push(`${f.label} is not a valid ${f.type}`);
    out[f.key] = v;
  }
  const unknown = Object.keys(given).filter((k) => !fields.some((f) => f.key === k));
  if (unknown.length > 0) errors.push(`Unknown fields: ${unknown.join(', ')}`);
  if (errors.length > 0) throw new DomainError('VALIDATION_FAILED', errors.join('; '));
  return out;
}
