import { describe, expect, it } from 'vitest';
import { dayIn } from '../../src';

describe('dayIn', () => {
  it("gives an instant's calendar day in the workspace's time zone", () => {
    // 01:30 on 1 March in Nairobi is still 28 February in UTC.
    expect(dayIn('2027-02-28T22:30:00Z', 'Africa/Nairobi')).toBe('2027-03-01');
    expect(dayIn('2027-02-28T22:30:00Z', 'UTC')).toBe('2027-02-28');
    expect(dayIn(null, 'UTC')).toBeNull();
    expect(dayIn('not a time', 'UTC')).toBeNull();
  });
});
