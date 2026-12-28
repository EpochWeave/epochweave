/**
 * Moments as people read them, in the workspace's time zone. How a date field shows is the
 * workspace's own format instead (values.ts).
 */
const STYLES = {
  /** "28 Dec 2026, 09:20" */
  dateTime: { dateStyle: 'medium', timeStyle: 'short' },
  /** To the second, for looking into what happened. */
  exact: { dateStyle: 'medium', timeStyle: 'medium' },
  /** "28 Dec 2026" */
  date: { dateStyle: 'medium' },
  /** Without the year, for things that happened lately: "28 Dec, 09:20" */
  recent: { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' },
  /** "28 Dec" */
  day: { day: 'numeric', month: 'short' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export function formatMoment(at: string, timeZone: string, style: keyof typeof STYLES = 'dateTime'): string {
  return new Intl.DateTimeFormat(undefined, { ...STYLES[style], timeZone }).format(new Date(at));
}
