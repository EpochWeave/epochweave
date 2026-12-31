import { Transformer } from '@napi-rs/image';
import { describe, expect, it } from 'vitest';
import type { PrintedDocument } from '@ew/shared/contracts';
import { drawPdf } from '../../src';
import { readPdf } from '../../src/testing';

const QUOTE: PrintedDocument = {
  heading: 'Quote',
  number: 'Q-0042',
  business: { name: 'Sherehe Hire', lines: ['Ngong Road 14, Nairobi', 'Tax number P051234567X'] },
  accent: '#0f766e',
  party: { label: 'Customer', name: 'Wanjikũ Ñandú Žižek', lines: ['Kĩambu Road'] },
  details: [{ label: 'Valid until', value: '10/01/2027' }],
  tables: [
    {
      columns: [
        { label: 'Item', amount: false },
        { label: 'Quantity', amount: true },
        { label: 'Amount', amount: true },
      ],
      rows: [['Tent', '3', 'KES 37,500.00']],
    },
  ],
  totals: [
    { label: 'Subtotal', value: 'KES 37,500.00' },
    { label: 'Total', value: 'KES 43,500.00' },
  ],
  notes: [{ label: 'Terms', text: 'Half on booking.\nThe rest on delivery.' }],
  signatures: ['Delivered by', 'Received by'],
  footer: 'Thank you',
};
const read = async (d: Partial<PrintedDocument>, logo: string | null = null): Promise<string[][]> =>
  readPdf(await drawPdf({ ...QUOTE, ...d }, logo));
const logo = async (format: 'png' | 'webp' | 'jpeg'): Promise<string> => {
  const picture = Transformer.fromRgbaPixels(new Uint8Array(120 * 40 * 4).fill(200), 120, 40);
  return `data:image/${format};base64,${(await picture[format](80)).toString('base64')}`;
};

describe('a drawn document', () => {
  it('prints everything once, with its accents, and no page count on a single page', async () => {
    expect(await read({})).toEqual([
      [
        'Sherehe Hire',
        'Quote',
        'Ngong Road 14, Nairobi',
        'Tax number P051234567X Q-0042',
        'Customer',
        'Valid until 10/01/2027',
        'Wanjikũ Ñandú Žižek',
        'Kĩambu Road',
        'Item Quantity Amount',
        'Tent 3 KES 37,500.00',
        'Subtotal KES 37,500.00',
        'Total KES 43,500.00',
        'Terms',
        'Half on booking.',
        'The rest on delivery.',
        'Delivered by Received by',
        'Thank you',
      ],
    ]);
  });

  it('prints several tables one after the other, each under what it lists', async () => {
    const [page = []] = await read({
      tables: [
        { heading: 'Work', columns: [{ label: 'What', amount: false }], rows: [['Fit tyre']] },
        {
          heading: 'Parts',
          columns: [
            { label: 'Part', amount: false },
            { label: 'Price', amount: true },
          ],
          rows: [['Tyre', 'KES 9.00']],
        },
      ],
    });
    expect(page.slice(page.indexOf('Work'), page.indexOf('Subtotal KES 37,500.00'))).toEqual([
      'Work',
      'What',
      'Fit tyre',
      'Parts',
      'Part Price',
      'Tyre KES 9.00',
    ]);
  });

  it('breaks a long table between rows, with its headings and a page count on every page', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => [
      `Item ${String(i + 1)} ${i % 9 === 0 ? 'with a long description '.repeat(6) : ''}`,
      '1',
      `KES ${String(i + 1)}.00`,
    ]);
    const pages = await read({ tables: [{ columns: QUOTE.tables[0]?.columns ?? [], rows }] });
    expect(pages.length).toBeGreaterThan(3);
    const last = pages.length;
    pages.forEach((lines, i) => {
      expect(lines.filter((l) => l === 'Item Quantity Amount')).toHaveLength(1);
      expect(lines.at(-1)).toBe(`Thank you Page ${String(i + 1)} of ${String(last)}`);
    });
    const amounts = pages.flat().flatMap((l) => /1 KES\s(\d+)\.00$/.exec(l)?.[1] ?? []);
    expect(amounts).toEqual(rows.map((_, i) => String(i + 1)));
    // A row's description starts on the page of its amount and does not go on over the next.
    for (const lines of pages) expect(lines[lines.indexOf('Item Quantity Amount') + 1]).toMatch(/^Item \d+/);
  });

  it('keeps amounts on the page beside a word without spaces, and prints a cell longer than a page', async () => {
    const columns = QUOTE.tables[0]?.columns ?? [];
    const [page] = await read({ tables: [{ columns, rows: [['x'.repeat(400), '7', 'KES 9.00']] }] });
    expect(page?.join('').replace(/[^x]/g, '').length).toBeGreaterThanOrEqual(400);
    expect(page?.some((l) => /^x+\u200b* 7 KES\s9\.00$/.test(l))).toBe(true);
    const long = await read({ tables: [{ columns, rows: [['word '.repeat(2000), '1', '1']] }] });
    expect(long.flat().join(' ').match(/word/g)).toHaveLength(2000);
  });

  it('takes a logo in any format it can be saved in, and goes on without one that is damaged', async () => {
    const plain = (await drawPdf(QUOTE, null)).length;
    for (const format of ['png', 'webp', 'jpeg'] as const) expect((await drawPdf(QUOTE, await logo(format))).length).toBeGreaterThan(plain);
    expect((await read({}, 'data:image/png;base64,AAAA'))[0]?.[0]).toBe('Sherehe Hire');
  });

  it('prints an address as text: nothing is fetched and nothing is a link', async () => {
    const url = 'https://example.com/logo.png';
    const bytes = await drawPdf(
      { ...QUOTE, notes: [{ text: url }], business: { name: url, lines: [] }, tables: [], totals: [], party: undefined },
      null,
    );
    expect(
      (await readPdf(bytes))
        .flat()
        .join(' ')
        .replace(/\u200b/g, ''),
    ).toContain(url);
    expect(Buffer.from(bytes).toString('latin1')).not.toMatch(/\/URI|\/Launch|\/JavaScript/);
  });
});
