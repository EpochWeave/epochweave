import { describe, expect, it } from 'vitest';
import { looseName, parseCsv } from '../src/shared/format/csv';

describe('reading CSV files', () => {
  it('reads quoted commas, doubled quotes, line breaks inside quotes and Windows line ends', () => {
    expect(
      parseCsv('\uFEFFDate,Description,Amount\r\n05/12/2026,"Rent, December",-45000\r\n06/12/2026,"He said ""hi""\nthen left",10\r\n\r\n'),
    ).toEqual([
      ['Date', 'Description', 'Amount'],
      ['05/12/2026', 'Rent, December', '-45000'],
      ['06/12/2026', 'He said "hi"\nthen left', '10'],
    ]);
  });

  it('reads semicolon files and keeps empty cells', () => {
    expect(parseCsv('a;b;c\n1;;3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
    ]);
  });

  it('compares headings loosely', () => {
    expect(looseName(' Txn. Date ')).toBe('txn date');
  });
});
