import { describe, expect, it } from 'vitest';
import type { FieldProps } from '@ew/shared/contracts';
import { importDate, importNumber, importRow } from '../../src';

const fields: FieldProps[] = [
  { object: 'b.line', key: 'date', type: 'date', label: 'Date' },
  { object: 'b.line', key: 'description', type: 'text', label: 'Description' },
  { object: 'b.line', key: 'amount', type: 'money', label: 'Amount' },
  { object: 'b.line', key: 'count', type: 'integer', label: 'Count' },
  { object: 'b.line', key: 'cleared', type: 'boolean', label: 'Cleared' },
  {
    object: 'b.line',
    key: 'kind',
    type: 'select',
    label: 'Kind',
    options: [
      { id: 'fee', label: 'Bank fee' },
      { id: 'transfer', label: 'Transfer' },
    ],
  },
];

describe('reading imported text', () => {
  it('reads numbers with separators, brackets and signs exactly', () => {
    expect(['1,250.50', '(300)', '-12', ' 007 ', '+5', '-0', '12.3.4', 'abc'].map(importNumber)).toEqual([
      '1250.50',
      '-300',
      '-12',
      '7',
      '5',
      '0',
      undefined,
      undefined,
    ]);
  });

  it('reads dates in the file’s format and refuses days that do not exist', () => {
    expect(importDate('2026-12-05')).toBe('2026-12-05');
    expect(importDate('05/12/2026', 'DD/MM/YYYY')).toBe('2026-12-05');
    expect(importDate('12/05/2026', 'MM/DD/YYYY')).toBe('2026-12-05');
    expect(importDate('5.1.2027', 'DD/MM/YYYY')).toBe('2027-01-05');
    expect(importDate('31/02/2026', 'DD/MM/YYYY')).toBeUndefined();
    expect(importDate('2026-12-05T10:00:00Z')).toBe('2026-12-05');
    expect(importDate('yesterday')).toBeUndefined();
  });

  it('turns a row into values by field type, leaving empty cells out', () => {
    expect(
      importRow(
        fields,
        { date: '05/12/2026', description: ' M-Pesa charge ', amount: '(35.00)', count: '', cleared: 'Yes', kind: 'Bank fee' },
        { dateFormat: 'DD/MM/YYYY', currency: 'KES' },
      ),
    ).toEqual({
      values: {
        date: '2026-12-05',
        description: 'M-Pesa charge',
        amount: { amount: '-35.00', currency: 'KES' },
        cleared: true,
        kind: 'fee',
      },
      errors: [],
    });
    expect(importRow(fields, { amount: 'USD 1,000' }).values['amount']).toEqual({ amount: '1000', currency: 'USD' });
  });

  it('says exactly what is wrong in a row', () => {
    expect(importRow(fields, { date: 'soon', amount: '12', count: '1.5', kind: 'Other', extra: 'x' }).errors).toEqual([
      'Date: "soon" is not a date (YYYY-MM-DD)',
      'Amount: say which currency "12" is in',
      'Count: "1.5" is not a whole number',
      'Kind: "Other" is not one of Bank fee, Transfer',
      'there is no field "extra"',
    ]);
  });

  it('reads several choices from one cell, by label or key, also where a label holds a comma', () => {
    const skills: FieldProps = {
      object: 'b.line',
      key: 'skills',
      type: 'multiSelect',
      label: 'Skills',
      options: [
        { id: 'wash', label: 'Wash' },
        { id: 'cut', label: 'Cut' },
        { id: 'both', label: 'Cut, wash and dry' },
      ],
    };
    const read = (skillsText: string): unknown => importRow([skills], { skills: skillsText });
    expect(read('Wash')).toEqual({ values: { skills: ['wash'] }, errors: [] });
    expect(read(' cut ; Wash, cut,')).toEqual({ values: { skills: ['cut', 'wash'] }, errors: [] });
    expect(read('wash, Cut, wash and dry, cut')).toEqual({ values: { skills: ['wash', 'both', 'cut'] }, errors: [] });
    expect(read('Wash, Dye')).toEqual({ values: {}, errors: ['Skills: "Dye" is not one of Wash, Cut, Cut, wash and dry'] });
  });
});
