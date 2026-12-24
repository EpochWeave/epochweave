/**
 * Display formatting. Amounts arrive as exact decimal text (the platform's JSON convention) and
 * stay text: Intl formats decimal strings without turning them into floating point.
 */
const DECIMAL = /^-?\d+(\.\d+)?$/;

export function formatNumber(value: string | null | undefined, locale?: string, opts: Intl.NumberFormatOptions = {}): string {
  if (value === null || value === undefined || value === '') return '';
  if (!DECIMAL.test(value)) return value;
  // Intl.NumberFormat formats strings exactly (ES2023); the cast keeps older type definitions happy.
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 20, ...opts }).format(value as unknown as number);
}

export function formatMoney(value: { amount: string; currency: string } | null | undefined, locale?: string): string {
  if (!value || !DECIMAL.test(value.amount)) return '';
  if (!/^[A-Z]{3}$/.test(value.currency)) return formatNumber(value.amount, locale, { minimumFractionDigits: 2 });
  return new Intl.NumberFormat(locale, { style: 'currency', currency: value.currency, currencyDisplay: 'code' }).format(
    value.amount as unknown as number,
  );
}

/** A calendar date ("YYYY-MM-DD") shown as itself, never shifted by a time zone. */
export function formatDate(value: string | null | undefined, locale?: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value ?? '';
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** An instant shown in the workspace's time zone. */
export function formatDateTime(value: string | null | undefined, timeZone = 'UTC', locale?: string): string {
  if (!value) return '';
  const t = new Date(value);
  if (Number.isNaN(t.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(t);
}
