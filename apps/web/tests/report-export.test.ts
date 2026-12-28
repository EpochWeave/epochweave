import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blockTable } from '../src/features/reports/export';
import type { ReportResult } from '../src/features/reports/domain/result';
import { crc32, workbook, workbookParts } from '../src/features/reports/xlsx';

const result: ReportResult = {
  report: 'report:t.sales',
  name: 'Sales',
  period: 'range',
  current: { from: '2026-10-01', to: '2026-12-31' },
  previous: { from: '2025-10-01', to: '2025-12-31' },
  compare: 'lastYear',
  blocks: [
    { id: 'trend', kind: 'line', dataset: 'orders', measures: ['sales', 'rate'], title: 'Sales by month' },
    { id: 'note', kind: 'text', options: { text: 'x' } },
  ],
  datasets: {
    orders: {
      kind: 'groups',
      dimensions: [{ id: 'month', label: 'Date', bucket: 'month' }],
      measures: [
        { id: 'sales', label: 'Sales', format: 'money', currency: 'KES' },
        { id: 'rate', label: 'Margin', format: 'percent', currency: null },
      ],
      rows: [
        {
          keys: ['2026-10-01'],
          labels: ['Oct 2026'],
          values: { sales: '1500.00', rate: '46.666667' },
          previous: { sales: '0', rate: null },
        },
        { keys: ['2026-11-01'], labels: ['Nov 2026'], values: { sales: '0', rate: null }, previous: { sales: '800.00', rate: '37.5' } },
      ],
      total: { values: { sales: '1500.00', rate: '46.666667' }, previous: { sales: '800.00', rate: '37.5' } },
    },
  },
};

describe('report exports', () => {
  it('turn a block into a table with exact numbers, its comparison and a total', () => {
    expect(blockTable(result, 'trend')?.rows).toEqual([
      ['Date', 'Sales (KES)', 'Sales, before', 'Margin', 'Margin, before'],
      ['Oct 2026', { value: 1500, format: 'money' }, { value: 0, format: 'money' }, { value: 46.666667, format: 'percent' }, null],
      ['Nov 2026', { value: 0, format: 'money' }, { value: 800, format: 'money' }, null, { value: 37.5, format: 'percent' }],
      [
        'Total',
        { value: 1500, format: 'money' },
        { value: 800, format: 'money' },
        { value: 46.666667, format: 'percent' },
        { value: 37.5, format: 'percent' },
      ],
    ]);
    expect(blockTable(result, 'note')).toBeUndefined();
  });

  it('write a workbook Excel can open: parts, sheet names, a zip with checksums', () => {
    expect(crc32(new TextEncoder().encode('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
    const trend = blockTable(result, 'trend');
    if (!trend) throw new Error('no table');
    const sheets = [trend, { name: 'Sales by month', rows: [['A & B <c>']] }];
    const parts = workbookParts(sheets);
    expect(Object.keys(parts)).toEqual(
      expect.arrayContaining([
        '[Content_Types].xml',
        'xl/workbook.xml',
        'xl/styles.xml',
        'xl/worksheets/sheet1.xml',
        'xl/worksheets/sheet2.xml',
      ]),
    );
    expect(parts['xl/workbook.xml']).toContain('name="Sales by month (2)"');
    expect(parts['xl/worksheets/sheet2.xml']).toContain('A &amp; B &lt;c&gt;');
    const bytes = workbook(sheets);
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    if (process.env['EW_WRITE_XLSX']) writeFileSync(process.env['EW_WRITE_XLSX'], bytes);
  });
});
