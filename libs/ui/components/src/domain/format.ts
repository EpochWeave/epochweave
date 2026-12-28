import { dateText, dateTimeText, moneyText, numberText, timeText, type DisplayFormats } from '@ew/shared/contracts';

/**
 * Display formatting with the formats of the workspace, or the person's own. Set once by the app;
 * calls that pass a locale format with that locale instead.
 */
let formats: DisplayFormats = { dateFormat: 'DD/MM/YYYY', timeFormat: '24h', numberFormat: '1,234.56' };
export function setDisplayFormats(next: DisplayFormats): void {
  formats = next;
}
export function displayFormats(): DisplayFormats {
  return formats;
}

export const formatNumber = (value: string | null | undefined, locale?: string, opts?: Intl.NumberFormatOptions): string =>
  numberText(value, formats, locale, opts);

export const formatMoney = (value: { amount: string; currency: string } | null | undefined, locale?: string): string =>
  moneyText(value, formats, locale);

export const formatDate = (value: string | null | undefined, locale?: string): string => dateText(value, formats, locale);

export const formatDateTime = (value: string | null | undefined, timeZone?: string, locale?: string): string =>
  dateTimeText(value, formats, timeZone, locale);

export const formatTime = (t: Date, timeZone?: string): string => timeText(t, formats, timeZone);
