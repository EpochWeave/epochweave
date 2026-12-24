import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { Money, DomainError, uuidv7, isUuid, stableStringify, snakeCase } from '../../src/index';

describe('Money', () => {
  it('parses decimals exactly and formats back', () => {
    expect(Money.parse('1200.50', 'KES').minor).toBe(120050n);
    expect(Money.parse('-0.05', 'KES').toDecimal()).toBe('-0.05');
    expect(Money.parse('7', 'UGX').toDecimal()).toBe('7');
    expect(Money.of(120050n, 'KES').format()).toBe('KSh 1,200.50');
  });

  it('rejects too many decimals, unknown currency and unsafe numbers', () => {
    expect(() => Money.parse('1.005', 'KES')).toThrow(DomainError);
    expect(() => Money.zero('XYZ')).toThrow(DomainError);
    expect(() => Money.of(0.1, 'KES')).toThrow(DomainError);
  });

  it('refuses arithmetic across currencies', () => {
    expect(() => Money.of(1, 'KES').add(Money.of(1, 'USD'))).toThrow(/Currency mismatch/);
  });

  it('round-trips any amount through decimal text (property)', async () => {
    await fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }), (minor) => {
        const m = Money.of(minor, 'KES');
        expect(Money.parse(m.toDecimal(), 'KES').equals(m)).toBe(true);
      }),
    );
  });

  it('addition is associative and commutative (property)', async () => {
    const amt = fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }).map((b) => Money.of(b, 'KES'));
    await fc.assert(
      fc.property(amt, amt, amt, (a, b, c) => {
        expect(
          a
            .add(b)
            .add(c)
            .equals(a.add(b.add(c))),
        ).toBe(true);
        expect(a.add(b).equals(b.add(a))).toBe(true);
      }),
    );
  });
});

describe('ids and json', () => {
  it('uuidv7 is valid and time ordered', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(isUuid(a)).toBe(true);
    expect(a < b).toBe(true);
    expect(a.charAt(14)).toBe('7');
  });

  it('stableStringify sorts keys deeply', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it('snakeCase converts identifiers', () => {
    expect(snakeCase('journalEntry')).toBe('journal_entry');
    expect(snakeCase('ledger.journalEntry')).toBe('ledger_journal_entry');
  });
});

describe('multiplyRound and currencies', () => {
  it('multiplies exactly and rounds half away from zero', async () => {
    const { multiplyRound } = await import('../../src');
    expect(multiplyRound('10.03', '129.5', 2)).toBe('1298.89');
    expect(multiplyRound('10', '129.5', 2)).toBe('1295.00');
    expect(multiplyRound('0.005', '1', 2)).toBe('0.01');
    expect(multiplyRound('-0.005', '1', 2)).toBe('-0.01');
    expect(multiplyRound('-0.004', '1', 2)).toBe('0.00');
    expect(multiplyRound('100', '0.0076916', 0)).toBe('1');
    expect(multiplyRound('3', '33.333333', 2)).toBe('100.00');
  });
  it('knows every ISO currency and its minor unit', async () => {
    const { currencyExponent, isCurrencyCode } = await import('../../src');
    expect(currencyExponent('KWD')).toBe(3);
    expect(currencyExponent('JPY')).toBe(0);
    expect(isCurrencyCode('NGN')).toBe(true);
    expect(isCurrencyCode('XYZ')).toBe(false);
  });
});
