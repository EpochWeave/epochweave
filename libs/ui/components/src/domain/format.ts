/**
 * Display formatting. Amounts arrive as exact decimal text (the platform's JSON convention) and
 * stay text: Intl formats decimal strings without turning them into floating point.
 */
const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * How dates, times and numbers are shown (ADR 0025): the workspace's formats, or the person's own.
 * Set once by the app; calls that pass a locale format with that locale instead.
 */
export interface DisplayFormats {
  readonly dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'D MMM YYYY';
  readonly timeFormat: '24h' | '12h';
  readonly numberFormat: '1,234.56' | '1.234,56' | '1 234,56' | "1'234.56";
}
let formats: DisplayFormats = { dateFormat: 'DD/MM/YYYY', timeFormat: '24h', numberFormat: '1,234.56' };
export function setDisplayFormats(next: DisplayFormats): void {
  formats = next;
}
export function displayFormats(): DisplayFormats {
  return formats;
}
/** The locale whose grouping and decimal marks match a number format. */
const NUMBER_LOCALE: Record<DisplayFormats['numberFormat'], string> = {
  '1,234.56': 'en-US',
  '1.234,56': 'de-DE',
  '1 234,56': 'fr-FR',
  "1'234.56": 'de-CH',
};
const numberLocale = (locale?: string): string => locale ?? NUMBER_LOCALE[formats.numberFormat];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A calendar day in the chosen date format. */
function dayText(y: number, m: number, d: number): string {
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

export function formatNumber(value: string | null | undefined, locale?: string, opts: Intl.NumberFormatOptions = {}): string {
  if (value === null || value === undefined || value === '') return '';
  if (!DECIMAL.test(value)) return value;
  // Intl.NumberFormat formats strings exactly (ES2023); the cast keeps older type definitions happy.
  return new Intl.NumberFormat(numberLocale(locale), { maximumFractionDigits: 20, ...opts }).format(value as unknown as number);
}

export function formatMoney(value: { amount: string; currency: string } | null | undefined, locale?: string): string {
  if (!value || !DECIMAL.test(value.amount)) return '';
  if (!/^[A-Z]{3}$/.test(value.currency)) return formatNumber(value.amount, locale, { minimumFractionDigits: 2 });
  return new Intl.NumberFormat(numberLocale(locale), { style: 'currency', currency: value.currency, currencyDisplay: 'code' }).format(
    value.amount as unknown as number,
  );
}

/** A calendar date ("YYYY-MM-DD") shown as itself, never shifted by a time zone. */
export function formatDate(value: string | null | undefined, locale?: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value ?? '';
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  if (locale === undefined) return dayText(y, m, d);
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** An instant shown in the workspace's time zone. */
export function formatDateTime(value: string | null | undefined, timeZone = 'UTC', locale?: string): string {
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
  return `${dayText(Number(parts['year']), Number(parts['month']), Number(parts['day']))} ${formatTime(t, timeZone)}`;
}

/** The time of an instant in the chosen clock (24-hour or 12-hour), in the time zone given. */
export function formatTime(t: Date, timeZone = 'UTC'): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: formats.timeFormat === '12h' ? 'numeric' : '2-digit',
    minute: '2-digit',
    hourCycle: formats.timeFormat === '12h' ? 'h12' : 'h23',
    timeZone,
  })
    .format(t)
    .replace(/\s?(am|pm)$/i, (x) => x.toUpperCase().replace(/^\s?/, ' '));
}
