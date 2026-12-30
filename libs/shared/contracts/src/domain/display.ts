import type { FieldProps } from './metadata';
import type { DATE_FORMATS, NUMBER_FORMATS, TIME_FORMATS } from './settings';

/**
 * How values look to people, on a screen and on a document. Amounts arrive as exact decimal text (the
 * platform's JSON convention) and stay text: Intl formats decimal strings without turning them into
 * floating point.
 */
const DECIMAL = /^-?\d+(\.\d+)?$/;

/** How dates, times and numbers are shown (ADR 0025): the workspace's formats, or the person's own. */
export interface DisplayFormats {
  readonly dateFormat: (typeof DATE_FORMATS)[number];
  readonly timeFormat: (typeof TIME_FORMATS)[number];
  readonly numberFormat: (typeof NUMBER_FORMATS)[number];
}

/** The locale whose grouping and decimal marks match a number format. */
const NUMBER_LOCALE: Record<DisplayFormats['numberFormat'], string> = {
  '1,234.56': 'en-US',
  '1.234,56': 'de-DE',
  '1 234,56': 'fr-FR',
  "1'234.56": 'de-CH',
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A calendar day in the chosen date format. */
function dayText(formats: DisplayFormats, y: number, m: number, d: number): string {
  const dd = String(d).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  switch (formats.dateFormat) {
    case 'MM/DD/YYYY':
      return `${mm}/${dd}/${String(y)}`;
    case 'YYYY-MM-DD':
      return `${String(y)}-${mm}-${dd}`;
    case 'D MMM YYYY':
      return `${String(d)} ${MONTHS[m - 1] ?? ''} ${String(y)}`;
    default:
      return `${dd}/${mm}/${String(y)}`;
  }
}

/** The digits after the point that say something: "2.50" has one. */
const decimals = (value: string): number => (value.split('.')[1] ?? '').replace(/0+$/, '').length;

export function numberText(
  value: string | null | undefined,
  formats: DisplayFormats,
  locale?: string,
  opts: Intl.NumberFormatOptions = {},
): string {
  if (value === null || value === undefined || value === '') return '';
  if (!DECIMAL.test(value)) return value;
  // Intl.NumberFormat formats strings exactly (ES2023); the cast keeps older type definitions happy.
  return new Intl.NumberFormat(locale ?? NUMBER_LOCALE[formats.numberFormat], { maximumFractionDigits: 20, ...opts }).format(
    value as unknown as number,
  );
}

/** An amount with its currency code, and never fewer digits than it was stored with. */
export function moneyText(
  value: { readonly amount: string; readonly currency: string } | null | undefined,
  formats: DisplayFormats,
  locale?: string,
): string {
  if (!value || !DECIMAL.test(value.amount)) return '';
  if (!/^[A-Z]{3}$/.test(value.currency)) return numberText(value.amount, formats, locale, { minimumFractionDigits: 2 });
  const money = (digits?: number): Intl.NumberFormat =>
    new Intl.NumberFormat(locale ?? NUMBER_LOCALE[formats.numberFormat], {
      style: 'currency',
      currency: value.currency,
      currencyDisplay: 'code',
      ...(digits !== undefined ? { maximumFractionDigits: digits } : {}),
    });
  const usual = money();
  const stored = decimals(value.amount);
  const exact = stored > (usual.resolvedOptions().maximumFractionDigits ?? 0) ? money(stored) : usual;
  return exact.format(value.amount as unknown as number);
}

/** A calendar date ("YYYY-MM-DD") shown as itself, never shifted by a time zone. */
export function dateText(value: string | null | undefined, formats: DisplayFormats, locale?: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value ?? '';
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  if (locale === undefined) return dayText(formats, y, m, d);
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** An instant shown in the time zone given. */
export function dateTimeText(value: string | null | undefined, formats: DisplayFormats, timeZone = 'UTC', locale?: string): string {
  if (!value) return '';
  const t = new Date(value);
  if (Number.isNaN(t.getTime())) return value;
  if (locale !== undefined) return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(t);
  // The day and the clock as the workspace (or the person) shows them, in the time zone given.
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone })
      .formatToParts(t)
      .map((p) => [p.type, p.value]),
  );
  return `${dayText(formats, Number(parts['year']), Number(parts['month']), Number(parts['day']))} ${timeText(t, formats, timeZone)}`;
}

/** The time of an instant in the chosen clock (24-hour or 12-hour), in the time zone given. */
export function timeText(t: Date, formats: DisplayFormats, timeZone = 'UTC'): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: formats.timeFormat === '12h' ? 'numeric' : '2-digit',
    minute: '2-digit',
    hourCycle: formats.timeFormat === '12h' ? 'h12' : 'h23',
    timeZone,
  })
    .format(t)
    .replace(/\s?(am|pm)$/i, (x) => x.toUpperCase().replace(/^\s?/, ' '));
}

/** Any stored value as plain text: strings as they are, structures as JSON, nothing as "". */
export function plainText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  return JSON.stringify(v);
}

export interface FieldTextContext {
  readonly formats: DisplayFormats;
  readonly timeZone: string;
  readonly locale?: string | undefined;
  /** Names of related records, by id, when known. */
  readonly relationTitle?: ((id: string) => string | undefined) | undefined;
}

/** A field's value as people read it. Empty values are "". */
export function fieldText(f: Pick<FieldProps, 'type' | 'options' | 'plain'>, v: unknown, ctx: FieldTextContext): string {
  if (v === null || v === undefined || v === '') return '';
  const option = (id: unknown): string => f.options?.find((o) => o.id === id)?.label ?? plainText(id);
  switch (f.type) {
    case 'integer':
      return f.plain === true ? plainText(v) : numberText(plainText(v), ctx.formats, ctx.locale);
    case 'decimal':
      return numberText(plainText(v), ctx.formats, ctx.locale);
    case 'money':
      return typeof v === 'object' ? moneyText(v as { amount: string; currency: string }, ctx.formats, ctx.locale) : plainText(v);
    case 'boolean':
      return v === true ? 'Yes' : 'No';
    case 'date':
      return dateText(plainText(v), ctx.formats, ctx.locale);
    case 'datetime':
      return dateTimeText(plainText(v), ctx.formats, ctx.timeZone, ctx.locale);
    case 'select':
    case 'status':
      return option(v);
    case 'multiSelect':
      return Array.isArray(v) ? v.map(option).join(', ') : plainText(v);
    case 'relation':
      return ctx.relationTitle?.(plainText(v)) ?? plainText(v);
    case 'person':
      return ctx.relationTitle?.(plainText(v)) ?? 'Someone who left';
    case 'file':
    case 'image':
      return Array.isArray(v) ? v.map((x: { readonly name: string }) => x.name).join(', ') : plainText(v);
    default:
      return plainText(v);
  }
}
