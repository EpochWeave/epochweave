import { todayIn } from '../../../shared/format/periods';
import type { RecordJson } from '../../../shared/format/values';

/** Days are "YYYY-MM-DD" and are counted as text, so no time zone can shift one. */
const DAY_MS = 86_400_000;
const at = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const addDays = (d: string, n: number): string => day(at(d) + n * DAY_MS);
export const daysBetween = (from: string, to: string): number => Math.round((at(to) - at(from)) / DAY_MS);
/** The Monday of a day's week. */
export const weekStart = (d: string): string => addDays(d, -((new Date(at(d)).getUTCDay() + 6) % 7));
export const monthStart = (d: string): string => `${d.slice(0, 7)}-01`;
export function addMonths(d: string, n: number): string {
  const [y = 0, m = 1] = d.split('-').map(Number);
  return day(Date.UTC(y, m - 1 + n, 1));
}

export type CalendarSpan = 'month' | 'week';

/** The whole weeks a calendar shows around a day. */
export function daysShown(span: CalendarSpan, focus: string): string[] {
  const first = weekStart(span === 'month' ? monthStart(focus) : focus);
  const last = span === 'month' ? addDays(weekStart(addDays(addMonths(focus, 1), -1)), 6) : addDays(first, 6);
  return Array.from({ length: daysBetween(first, last) + 1 }, (_, i) => addDays(first, i));
}

export type DateKind = 'date' | 'datetime';

/** The day a stored date or moment falls on, in the workspace's time zone. */
export function dayOf(kind: DateKind, value: unknown, timeZone: string): string | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  if (kind === 'date') return value.slice(0, 10);
  const t = new Date(value);
  return Number.isNaN(t.getTime()) ? undefined : todayIn(timeZone, t);
}

/** How far the zone's clock is ahead of UTC at a moment. */
function ahead(timeZone: string, ms: number): number {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(ms));
  const n = (t: string): number => Number(p.find((x) => x.type === t)?.value ?? 0);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(ms / 1000) * 1000;
}

/** The moment a wall clock in the zone shows this day and time. */
export function momentOf(d: string, time: string, timeZone: string): string {
  const wall = Date.parse(`${d}T${time}:00Z`);
  const guess = wall - ahead(timeZone, wall);
  return new Date(wall - ahead(timeZone, guess)).toISOString();
}

/** A stored date or moment some days later. A moment keeps its time on the wall, also over a clock change. */
export function movedBy(kind: DateKind, value: string, days: number, timeZone: string): string {
  if (kind === 'date') return addDays(value.slice(0, 10), days);
  const from = Date.parse(value);
  const to = from + days * DAY_MS;
  return new Date(to + ahead(timeZone, from) - ahead(timeZone, to)).toISOString();
}

export interface CalendarEvent {
  readonly record: RecordJson;
  readonly from: string;
  /** The last day, the same as the first when it has none or an earlier one. */
  readonly to: string;
}

export function eventsOf(
  records: readonly RecordJson[],
  dates: { readonly start: { key: string; kind: DateKind }; readonly end?: { key: string; kind: DateKind } | undefined },
  timeZone: string,
): CalendarEvent[] {
  return records.flatMap((record) => {
    const from = dayOf(dates.start.kind, record.values[dates.start.key], timeZone);
    if (from === undefined) return [];
    const end = dates.end ? dayOf(dates.end.kind, record.values[dates.end.key], timeZone) : undefined;
    return [{ record, from, to: end !== undefined && end > from ? end : from }];
  });
}

export interface PlacedEvent {
  readonly event: CalendarEvent;
  /** The row it takes in its week, so that one over several days stays level. */
  readonly lane: number;
  /** Columns 0 to 6. */
  readonly column: number;
  readonly days: number;
  readonly startsHere: boolean;
  readonly endsHere: boolean;
}

/** A week's events in rows: longer ones first, then by what was given (their time). */
export function placeWeek(events: readonly CalendarEvent[], monday: string): PlacedEvent[] {
  const sunday = addDays(monday, 6);
  const here = events
    .filter((e) => e.from <= sunday && e.to >= monday)
    .map((event, order) => {
      const from = event.from < monday ? monday : event.from;
      const to = event.to > sunday ? sunday : event.to;
      return { event, order, column: daysBetween(monday, from), days: daysBetween(from, to) + 1 };
    })
    .sort((a, b) => a.column - b.column || b.days - a.days || a.order - b.order);
  const lanes: number[] = [];
  return here.map(({ event, column, days }) => {
    let lane = lanes.findIndex((free) => free <= column);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = column + days;
    return { event, lane, column, days, startsHere: event.from >= monday, endsHere: event.to <= sunday };
  });
}
