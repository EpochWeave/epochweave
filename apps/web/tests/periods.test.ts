import { describe, expect, it } from 'vitest';
import { REPORT_AS_OF_PRESETS, REPORT_RANGE_PRESETS } from '@ew/shared/contracts';
import { AS_OF_PRESETS, RANGE_PRESETS, asOfFor, rangeFor, todayIn } from '../src/shared/format/periods';

describe('report periods', () => {
  it('give months, quarters and years around a day, across year ends and leap years', () => {
    expect(rangeFor('thisMonth', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(rangeFor('lastMonth', '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(rangeFor('thisQuarter', '2026-11-30')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
    expect(rangeFor('lastQuarter', '2027-02-01')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
    expect(rangeFor('thisYear', '2026-06-01')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(rangeFor('lastYear', '2026-06-01')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  });

  it('give the last days and months, today and this month included', () => {
    expect(rangeFor('last30Days', '2027-01-01')).toEqual({ from: '2026-12-03', to: '2027-01-01' });
    expect(rangeFor('last90Days', '2028-03-01')).toEqual({ from: '2027-12-03', to: '2028-03-01' });
    expect(rangeFor('last12Months', '2027-01-01')).toEqual({ from: '2026-02-01', to: '2027-01-31' });
  });

  it('are offered for every period a report can open with', () => {
    expect(RANGE_PRESETS.map((p) => p.id)).toEqual([...REPORT_RANGE_PRESETS]);
    expect(AS_OF_PRESETS.map((p) => p.id)).toEqual([...REPORT_AS_OF_PRESETS]);
  });

  it('give dates to report as of', () => {
    expect(asOfFor('today', '2026-12-24')).toBe('2026-12-24');
    expect(asOfFor('endOfLastMonth', '2026-03-05')).toBe('2026-02-28');
    expect(asOfFor('endOfLastQuarter', '2026-02-10')).toBe('2025-12-31');
    expect(asOfFor('endOfLastQuarter', '2026-12-24')).toBe('2026-09-30');
    expect(asOfFor('endOfLastYear', '2026-12-24')).toBe('2025-12-31');
  });

  it('know today in the workspace time zone', () => {
    const late = new Date('2026-12-24T22:30:00Z');
    expect(todayIn('Africa/Nairobi', late)).toBe('2026-12-25');
    expect(todayIn('America/New_York', late)).toBe('2026-12-24');
  });
});
