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
