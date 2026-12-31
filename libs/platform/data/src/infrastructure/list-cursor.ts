import { DomainError } from '@ew/shared/utils';

/** One column of a list's full order. */
export interface SortKey {
  readonly expr: string;
  readonly type: string;
  readonly desc: boolean;
  readonly nullable: boolean;
}

/** An opaque cursor: a kind letter, a dot, then base64url JSON. */
export function cursor(kind: string, value: unknown): string {
  return `${kind}.${Buffer.from(JSON.stringify(value)).toString('base64url')}`;
}

export function parseCursor<T>(raw: string, kind: string, valid: (v: unknown) => boolean): T {
  if (!raw.startsWith(`${kind}.`)) throw new DomainError('VALIDATION_FAILED', 'Invalid cursor');
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(raw.slice(kind.length + 1), 'base64url').toString('utf8'));
  } catch {
    throw new DomainError('VALIDATION_FAILED', 'Invalid cursor');
  }
  if (!valid(v)) throw new DomainError('VALIDATION_FAILED', 'Invalid cursor');
  return v as T;
}

/**
 * Rows strictly after the given sort values, in the list's order: for each key, the earlier keys
 * equal and this one later. "Later" follows the direction, and empty values come last, so after
 * a value come the larger (or smaller) ones and then the empty ones; after an empty value only
 * ties on the next keys. Values are text cast back to the column's type.
 */
export function afterKeys(keys: readonly SortKey[], values: readonly (string | null)[], params: unknown[]): string {
  const ph = (v: string, type: string): string => {
    params.push(v);
    return `$${String(params.length)}::${type}`;
  };
  const eq = (k: SortKey, v: string | null): string => (v === null ? `${k.expr} IS NULL` : `${k.expr} = ${ph(v, k.type)}`);
  const later = (k: SortKey, v: string | null): string => {
    if (v === null) return 'false';
    const cmp = `${k.expr} ${k.desc ? '<' : '>'} ${ph(v, k.type)}`;
    return k.nullable ? `(${cmp} OR ${k.expr} IS NULL)` : cmp;
  };
  const branches = keys.map((k, i) =>
    [...keys.slice(0, i).map((e, j) => eq(e, values[j] ?? null)), later(k, values[i] ?? null)].join(' AND '),
  );
  return `(${branches.map((b) => `(${b})`).join(' OR ')})`;
}
