import { describe, expect, it } from 'vitest';
import { addDays, instantInZone } from '../../src';

describe('days and times in a time zone', () => {
  it('counts calendar days across months and leap years', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('gives the instant of a wall-clock time, also on the day the clocks change', () => {
    expect(instantInZone('2026-12-27', '09:30', 'Africa/Nairobi').toISOString()).toBe('2026-12-27T06:30:00.000Z');
    expect(instantInZone('2026-03-29', '00:30', 'Europe/London').toISOString()).toBe('2026-03-29T00:30:00.000Z');
    expect(instantInZone('2026-03-29', '09:00', 'Europe/London').toISOString()).toBe('2026-03-29T08:00:00.000Z');
    expect(instantInZone('2026-10-25', '09:00', 'Europe/London').toISOString()).toBe('2026-10-25T09:00:00.000Z');
  });
});
