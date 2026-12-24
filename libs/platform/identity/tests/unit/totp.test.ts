import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, verifyTotp, totpUri } from '../../src/domain/totp';

// RFC 6238 appendix B: the SHA-1 key "12345678901234567890", eight-digit codes.
const KEY = Buffer.from('12345678901234567890');

describe('TOTP', () => {
  it('gives the RFC 6238 test values', () => {
    const at = (s: number) => Math.floor(s / 30);
    expect(hotp(KEY, at(59), 8)).toBe('94287082');
    expect(hotp(KEY, at(1111111109), 8)).toBe('07081804');
    expect(hotp(KEY, at(1234567890), 8)).toBe('89005924');
    expect(hotp(KEY, at(2000000000), 8)).toBe('69279037');
  });

  it('round-trips base32 and accepts a code one step either side, nothing further', () => {
    const secret = base32Encode(KEY);
    expect(base32Decode(secret).equals(KEY)).toBe(true);
    const now = new Date(1_800_000_000_000);
    const step = Math.floor(now.getTime() / 30_000);
    expect(verifyTotp(secret, hotp(KEY, step), now)).toBe(step);
    expect(verifyTotp(secret, hotp(KEY, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(secret, hotp(KEY, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(secret, hotp(KEY, step - 2), now)).toBeUndefined();
    expect(verifyTotp(secret, 'abcdef', now)).toBeUndefined();
    expect(totpUri(secret, 'a@b.test')).toContain('otpauth://totp/EpochWeave%3Aa%40b.test?secret=');
  });
});
