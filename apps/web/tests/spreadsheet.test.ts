import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSheet } from '../src/shared/format/spreadsheet';
import { workbook } from '../src/shared/format/xlsx';

const asFile = (bytes: Uint8Array | string): File => new File([bytes as BlobPart], 'prices.xlsx');

describe('reading a spreadsheet', () => {
  it('takes the first sheet people see, with dates and amounts as they are meant', async () => {
    const rows = await readSheet(asFile(readFileSync(join(import.meta.dirname, 'fixtures/prices.xlsx'))));
    expect(rows).toEqual([
      ['Code', 'Room', 'Rate', 'From', 'Checked at', 'Open'],
      ['ACA', 'Acacia & "Tent"', '9500.5', '2027-01-15', '2026-12-29 14:30', 'Yes'],
      ['FIG', '', '', '', '', 'No', '', 'far'],
      ['0712', '0.3'],
    ]);
  });

  it('reads back what the app writes', async () => {
    const bytes = workbook([
      {
        name: 'Rooms',
        rows: [
          ['Room', 'Rate', 'Phone'],
          ['Fig <cottage>', { value: 17500.25, format: 'money' }, '0712 000 101'],
          ['Olive', null, ''],
        ],
      },
    ]);
    expect(await readSheet(asFile(bytes))).toEqual([
      ['Room', 'Rate', 'Phone'],
      ['Fig <cottage>', '17500.25', '0712 000 101'],
      expect.arrayContaining(['Olive']),
    ]);
  });

  it('reads CSV by what is in it, whatever its name', async () => {
    expect(await readSheet(asFile('Code;Rate\nACA;9500'))).toEqual([
      ['Code', 'Rate'],
      ['ACA', '9500'],
    ]);
  });

  it('says so when it is another kind of file', async () => {
    await expect(readSheet(asFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1])))).rejects.toThrow(/Save it as .xlsx/);
    await expect(readSheet(asFile(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])))).rejects.toThrow(/cannot be read/);
  });
});
