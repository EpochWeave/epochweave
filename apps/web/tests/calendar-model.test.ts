import { describe, expect, it } from 'vitest';
import {
  addMonths,
  dayOf,
  daysShown,
  eventsOf,
  momentOf,
  movedBy,
  placeWeek,
  weekStart,
} from '../src/features/records/views/calendar-model';
import type { RecordJson } from '../src/shared/format/values';

const NAIROBI = 'Africa/Nairobi';
const record = (id: string, values: Record<string, unknown>): RecordJson => ({
  id,
  object: 'custom.booking',
  version: 1,
  createdAt: '',
  updatedAt: '',
  createdBy: { type: 'user', id: 'u' },
  updatedBy: { type: 'user', id: 'u' },
  values,
});

describe('the days a calendar shows', () => {
  it('are whole weeks from Monday', () => {
    expect(weekStart('2026-12-27')).toBe('2026-12-21');
    const december = daysShown('month', '2026-12-29');
    expect([december[0], december.at(-1), december.length]).toEqual(['2026-11-30', '2027-01-03', 35]);
    expect(daysShown('month', '2027-02-10')).toHaveLength(28);
    expect(daysShown('week', '2026-12-29')).toHaveLength(7);
  });
  it('go on over the end of a year', () => {
    expect(addMonths('2026-12-29', 1)).toBe('2027-01-01');
    expect(addMonths('2027-01-31', -1)).toBe('2026-12-01');
  });
});

describe('a moment', () => {
  it('is on its day in the workspace, not in UTC', () => {
    expect(dayOf('datetime', '2026-12-28T22:30:00.000Z', NAIROBI)).toBe('2026-12-29');
    expect(dayOf('date', '2026-12-28', NAIROBI)).toBe('2026-12-28');
    expect(dayOf('datetime', null, NAIROBI)).toBeUndefined();
  });
  it('keeps its time on the wall when it moves, also over a clock change', () => {
    expect(momentOf('2026-12-29', '09:00', NAIROBI)).toBe('2026-12-29T06:00:00.000Z');
    expect(movedBy('datetime', '2026-12-28T22:30:00.000Z', 3, NAIROBI)).toBe('2026-12-31T22:30:00.000Z');
    const before = momentOf('2027-03-27', '10:00', 'Europe/London');
    expect(movedBy('datetime', before, 1, 'Europe/London')).toBe(momentOf('2027-03-28', '10:00', 'Europe/London'));
    expect(movedBy('date', '2026-12-31', 1, NAIROBI)).toBe('2027-01-01');
  });
});

describe('a week', () => {
  const dates = { start: { key: 'from', kind: 'date' as const }, end: { key: 'to', kind: 'date' as const } };
  const events = eventsOf(
    [
      record('long', { from: '2026-12-26', to: '2026-12-30' }),
      record('one', { from: '2026-12-29' }),
      record('backwards', { from: '2026-12-31', to: '2026-12-01' }),
      record('none', {}),
    ],
    dates,
    NAIROBI,
  );

  it('leaves out records without a date, and treats an end before the start as one day', () => {
    expect(events.map((e) => [e.record.id, e.from, e.to])).toEqual([
      ['long', '2026-12-26', '2026-12-30'],
      ['one', '2026-12-29', '2026-12-29'],
      ['backwards', '2026-12-31', '2026-12-31'],
    ]);
  });
  it('keeps a record over several days level, and uses a row again once it is free', () => {
    const at = (monday: string) =>
      placeWeek(events, monday).map((p) => [p.event.record.id, p.lane, p.column, p.days, p.startsHere, p.endsHere]);
    expect(at('2026-12-21')).toEqual([['long', 0, 5, 2, true, false]]);
    expect(at('2026-12-28')).toEqual([
      ['long', 0, 0, 3, false, true],
      ['one', 1, 1, 1, true, true],
      ['backwards', 0, 3, 1, true, true],
    ]);
  });
});
