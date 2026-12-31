import type { REPORT_AS_OF_PRESETS, REPORT_RANGE_PRESETS } from '@ew/shared/contracts';

/**
 * Report periods from a day ("YYYY-MM-DD" in the workspace's time zone). Pure calendar arithmetic
 * on dates as text, so no time zone can shift a day.
 */
export type RangePreset = (typeof REPORT_RANGE_PRESETS)[number];
export type AsOfPreset = (typeof REPORT_AS_OF_PRESETS)[number];

export const RANGE_PRESETS: readonly { id: RangePreset; label: string }[] = [
  { id: 'thisMonth', label: 'This month' },
  { id: 'lastMonth', label: 'Last month' },
  { id: 'thisQuarter', label: 'This quarter' },
  { id: 'lastQuarter', label: 'Last quarter' },
  { id: 'thisYear', label: 'This year' },
  { id: 'lastYear', label: 'Last year' },
  { id: 'last30Days', label: 'Last 30 days' },
  { id: 'last90Days', label: 'Last 90 days' },
  { id: 'last12Months', label: 'Last 12 months' },
];
export const AS_OF_PRESETS: readonly { id: AsOfPreset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'endOfLastMonth', label: 'End of last month' },
  { id: 'endOfLastQuarter', label: 'End of last quarter' },
  { id: 'endOfLastYear', label: 'End of last year' },
];

const pad = (n: number): string => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number): string => `${String(y)}-${pad(m)}-${pad(d)}`;
/** The last day of month m (1-12) of year y. */
const lastDay = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
const parts = (day: string): [number, number] => {
  const [y = 0, m = 1] = day.split('-').map(Number);
  return [y, m];
};
/** A day moved by n days. */
const days = (day: string, n: number): string => {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
/** Month m of year y moved by n months, as [year, month]. */
const shift = (y: number, m: number, n: number): [number, number] => {
  const i = y * 12 + (m - 1) + n;
  return [Math.floor(i / 12), (i % 12) + 1];
};

export function rangeFor(preset: RangePreset, today: string): { from: string; to: string } {
  const [y, m] = parts(today);
  const month = (yy: number, mm: number) => ({ from: ymd(yy, mm, 1), to: ymd(yy, mm, lastDay(yy, mm)) });
  const quarterStart = m - ((m - 1) % 3);
  switch (preset) {
    case 'thisMonth':
      return month(y, m);
    case 'lastMonth':
      return month(...shift(y, m, -1));
    case 'thisQuarter': {
      const [ey, em] = shift(y, quarterStart, 2);
      return { from: ymd(y, quarterStart, 1), to: ymd(ey, em, lastDay(ey, em)) };
    }
    case 'lastQuarter': {
      const [sy, sm] = shift(y, quarterStart, -3);
      const [ey, em] = shift(sy, sm, 2);
      return { from: ymd(sy, sm, 1), to: ymd(ey, em, lastDay(ey, em)) };
    }
    case 'thisYear':
      return { from: ymd(y, 1, 1), to: ymd(y, 12, 31) };
    case 'lastYear':
      return { from: ymd(y - 1, 1, 1), to: ymd(y - 1, 12, 31) };
    case 'last30Days':
      return { from: days(today, -29), to: today };
    case 'last90Days':
      return { from: days(today, -89), to: today };
    // Whole months, this one included, so that a chart by month has no part of one at its start.
    case 'last12Months': {
      const [sy, sm] = shift(y, m, -11);
      return { from: ymd(sy, sm, 1), to: ymd(y, m, lastDay(y, m)) };
    }
  }
}

export function asOfFor(preset: AsOfPreset, today: string): string {
  const [y, m] = parts(today);
  switch (preset) {
    case 'today':
      return today;
    case 'endOfLastMonth': {
      const [py, pm] = shift(y, m, -1);
      return ymd(py, pm, lastDay(py, pm));
    }
    case 'endOfLastQuarter': {
      const [py, pm] = shift(y, m - ((m - 1) % 3), -1);
      return ymd(py, pm, lastDay(py, pm));
    }
    case 'endOfLastYear':
      return ymd(y - 1, 12, 31);
  }
}

/** Today's date in a time zone, as "YYYY-MM-DD". */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t: string): string => p.find((x) => x.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
