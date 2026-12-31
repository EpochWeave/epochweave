import { describe, expect, it } from 'vitest';
import { engineFormula, type FormulaKind } from '../../src/domain/formulas';

const kinds = new Map<string, FormulaKind>([
  ['saved', 'money'],
  ['owed', 'money'],
  ['hours', 'number'],
  ['start', 'date'],
  ['end', 'date'],
]);
const money = (f: string): string => engineFormula(f, kinds, { kind: 'money', currency: 'KES' });
const other = (f: string): string => engineFormula(f, kinds, { kind: 'other' });
const number = (f: string): string => engineFormula(f, kinds, { kind: 'number' });

describe('a formula as people write it, for the engine', () => {
  it('takes a plain number beside an amount for an amount', () => {
    expect(money('MAX(0, saved - owed)')).toBe('MAX(MONEY(0, "KES"), saved - owed)');
    expect(money('IF(hours > 0, saved / hours, 0)')).toBe('IF(hours > 0, saved / hours, MONEY(0, "KES"))');
    expect(other('IF(saved>1000 AND NOT ISBLANK(owed), "Big", "Small")')).toBe(
      'IF(saved > MONEY(1000, CURRENCY(saved)) AND NOT ISBLANK(owed), "Big", "Small")',
    );
    expect(engineFormula('MAX(0, saved - owed)', kinds, { kind: 'money' })).toBe('MAX((saved - saved), saved - owed)');
    expect(money('saved + 50')).toBe('saved + MONEY(50, "KES")');
    expect(money('saved * MAX(0, hours - 2)')).toBe('saved * MAX(0, hours - 2)');
    expect(money('COALESCE(owed, 0) * 3')).toBe('COALESCE(owed, MONEY(0, "KES")) * 3');
  });

  it('rounds to decimals', () => {
    expect(money('ROUND(saved / 12, 2)')).toBe('ROUND(saved / 12, 0.01)');
    expect(number('ROUND(hours, 0)')).toBe('ROUND(hours, 1)');
    expect(number('ROUND(hours, 0.5)')).toBe('ROUND(hours, 0.5)');
  });

  it('counts days with dates', () => {
    expect(number('end - start')).toBe('DAYS(start, end)');
    expect(number('(end - start + 1) * hours')).toBe('(DAYS(start, end) + 1) * hours');
    expect(other('start + 7')).toBe('ADDDAYS(start, 7)');
    expect(other('end - hours')).toBe('ADDDAYS(end, -(hours))');
  });

  it('takes a day that is not known yet for neither before nor after another', () => {
    const known = (f: string): string => engineFormula(f, kinds, { kind: 'number', emptyDates: true });
    expect(known('IF(end > start, end - start, 0)')).toBe(
      'IF((NOT ISBLANK(end) AND NOT ISBLANK(start) AND end > start), DAYS(start, end), 0)',
    );
    expect(known('IF(start + 7 < end, 1, 0)')).toBe('IF((NOT ISBLANK(start) AND NOT ISBLANK(end) AND ADDDAYS(start, 7) < end), 1, 0)');
    expect(known('IF(hours > 7, 1, 0)')).toBe('IF(hours > 7, 1, 0)');
  });

  it('gives the kind of value the field holds', () => {
    expect(number('saved / hours')).toBe('AMOUNT(saved / hours)');
    expect(number('saved / owed')).toBe('saved / owed');
    expect(money('hours * 200')).toBe('MONEY(hours * 200, "KES")');
  });

  it('leaves what it cannot read as it is', () => {
    for (const f of ['MAX(0, saved', 'saved saved', 'saved ? 1', '', 'saved +']) expect(money(f)).toBe(f);
  });
});
