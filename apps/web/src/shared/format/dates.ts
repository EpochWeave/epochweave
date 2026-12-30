import { displayFormats } from '@ew/ui/components';

/**
 * Moments as people read them, with the month in letters, in the workspace's time zone. Day or month
 * first and the 12 or 24 hour clock are the workspace's or the person's choice, not the browser's.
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
  const { dateFormat, timeFormat } = displayFormats();
  const locale = dateFormat.startsWith('MM') ? 'en-US' : 'en-GB';
  return new Intl.DateTimeFormat(locale, { ...STYLES[style], hourCycle: timeFormat === '12h' ? 'h12' : 'h23', timeZone }).format(
    new Date(at),
  );
}

/** How long ago, short: "40 minutes", "2 hours", "Yesterday", "3 days". */
export function since(at: string, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(at).getTime()) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${String(minutes)} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${String(hours)} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'Yesterday' : `${String(days)} days`;
}

/** How long ago, in a sentence: "2 hours ago", "yesterday", "just now". */
export function ago(at: string, now: Date = new Date()): string {
  const s = since(at, now);
  return s === 'Just now' || s === 'Yesterday' ? s.toLowerCase() : `${s} ago`;
}
