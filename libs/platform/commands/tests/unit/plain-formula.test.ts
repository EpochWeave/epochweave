import { beforeAll, describe, expect, it } from 'vitest';
import { createNodeEngine, type Engine, type ModelElement } from '@ew/kernel';
import { plainProblem, roundingMistakes } from '../../src/domain/plain-formula';

const NAMES = [
  { name: 'qty', label: 'Quantity' },
  { name: 'dailyRate', label: 'Daily rate' },
  { name: 'due', label: 'Due' },
];
let engine: Engine;
beforeAll(async () => {
  engine = await createNodeEngine();
});
/** What the real engine says about a formula, in plain words. */
const said = (formula: string): string | undefined => {
  const types = { qty: 'number', dailyRate: 'money', due: 'date' } as const;
  const inputs = Object.entries(types).map(([name, type]): ModelElement => ({ kind: 'input', name, type }));
  const [problem] = engine.check({ elements: [...inputs, { kind: 'value', name: 'x', formula }] }).diagnostics;
  return problem && plainProblem(problem.message, NAMES).message;
};

describe('problems in plain words', () => {
  it.each([
    ['quantity * 2', 'There is no field called “quantity”. Did you mean qty (Quantity)?'],
    ['QTY * 2', 'There is no field called “QTY”. Did you mean qty (Quantity)?'],
    ['dailyRat * 2', 'There is no field called “dailyRat”. Did you mean dailyRate (Daily rate)?'],
    ['weather * 2', 'There is no field called “weather”. Insert one from the list'],
    ['DAYS(today, due)', 'Today’s date cannot be used: the result is worked out when a record is saved, not every day'],
    ['dailyRate + 5', 'An amount of money cannot be added to a number'],
    ['dailyRate > 5', 'An amount of money cannot be compared with a number'],
    ['dailyRate * dailyRate', 'An amount can be multiplied with a number, not with another amount'],
    ['due + 7', 'To move a date by days, write ADDDAYS(date, 7)'],
    ['IF(qty > 1, dailyRate, 5)', 'IF must give the same kind both ways; here it gives an amount of money or a number'],
    ['IF(qty > 1, 2)', 'IF needs 3 values between its brackets, separated by commas; it has 2'],
    ['TOTAL(qty)', 'There is no function called TOTAL'],
    ['qty *', 'The formula is not finished'],
    ['(qty', 'A closing bracket ) is missing'],
    ['"big', 'A text needs a " at its end too'],
    ['qty × 2', '“×” cannot be used here; write *'],
    ['qty qty', 'Something is missing here, such as + or * between two values'],
    ['x + 1', 'A calculation cannot use its own result'],
  ])('%s: %s', (formula, message) => {
    expect(said(formula)).toBe(message);
  });

  it('gives what the engine says when nothing better is known', () => {
    expect(plainProblem('something new went wrong', NAMES)).toEqual({ message: 'Something new went wrong' });
  });
});

describe('rounding as in a spreadsheet', () => {
  it('is pointed out, with what to write instead', () => {
    expect(roundingMistakes('ROUND(dailyRate * (qty + 1), 2)')).toEqual([
      expect.objectContaining({
        start: 29,
        end: 30,
        instead: '0.01',
        message: expect.stringContaining('For 2 decimals write 0.01') as string,
      }),
    ]);
    expect(roundingMistakes('round(qty, 0)')[0]?.instead).toBe('1');
    expect(roundingMistakes('ROUND(qty, 0.05) + ROUND(qty, 1) + ROUND(qty, 100)')).toEqual([]);
  });
});
