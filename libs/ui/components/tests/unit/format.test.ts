import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatMoney, formatNumber } from '../../src/domain/format';

describe('formatting', () => {
  it('keeps every digit of an exact decimal', () => {
    expect(formatNumber('12345678901234567.89', 'en-US')).toBe('12,345,678,901,234,567.89');
    expect(formatNumber('0.1', 'en-US')).toBe('0.1');
  });

  it('shows amounts with their currency code', () => {
    expect(formatMoney({ amount: '1500.5', currency: 'KES' }, 'en-US')).toMatch(/KES\s?1,500\.50/);
  });

  it('passes through text that is not a number, and empties', () => {
    expect(formatNumber('n/a')).toBe('n/a');
    expect(formatNumber(null)).toBe('');
    expect(formatMoney(null)).toBe('');
  });

  it('never shifts a calendar date by time zone', () => {
    expect(formatDate('2026-03-01', 'en-US')).toBe('Mar 1, 2026');
  });

  it('shows instants in the given time zone', () => {
    expect(formatDateTime('2026-03-01T21:30:00Z', 'Africa/Nairobi', 'en-US')).toMatch(/Mar 2, 2026.*12:30/);
  });
});

describe('display formats', () => {
  it('show days, clocks and numbers the way the workspace or the person chose', async () => {
    const { setDisplayFormats } = await import('../../src/domain/format');
    setDisplayFormats({ dateFormat: 'DD/MM/YYYY', timeFormat: '24h', numberFormat: '1,234.56' });
    expect(formatDate('2026-03-01')).toBe('01/03/2026');
    expect(formatDateTime('2026-03-01T21:30:00Z', 'Africa/Nairobi')).toBe('02/03/2026 00:30');
    expect(formatNumber('1234.5')).toBe('1,234.5');
    setDisplayFormats({ dateFormat: 'MM/DD/YYYY', timeFormat: '12h', numberFormat: '1.234,56' });
    expect(formatDate('2026-03-01')).toBe('03/01/2026');
    expect(formatDateTime('2026-03-01T21:30:00Z', 'Africa/Nairobi')).toBe('03/02/2026 12:30 AM');
    expect(formatNumber('1234.5')).toBe('1.234,5');
    setDisplayFormats({ dateFormat: 'D MMM YYYY', timeFormat: '24h', numberFormat: '1,234.56' });
    expect(formatDate('2026-12-24')).toBe('24 Dec 2026');
    // A locale given by the caller still wins.
    expect(formatDate('2026-03-01', 'en-US')).toBe('Mar 1, 2026');
  });
});
