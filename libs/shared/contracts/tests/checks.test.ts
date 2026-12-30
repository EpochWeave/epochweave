import { describe, expect, it } from 'vitest';
import { checksModel, checkText, comparable, comparisonsFor, readChecks, unfinished, type Check, type FieldProps } from '../src';

const f = (key: string, type: FieldProps['type'], more: Partial<FieldProps> = {}): FieldProps => ({
  object: 'custom.booking',
  key,
  type,
  label: key.charAt(0).toUpperCase() + key.slice(1),
  ...more,
});
const fields = [
  f('arrives', 'date'),
  f('departs', 'date'),
  f('checkIn', 'datetime'),
  f('total', 'money'),
  f('paid', 'money'),
  f('guests', 'integer'),
  f('kind', 'select', { options: [{ id: 'tent', label: 'Tent' }] }),
  f('agreed', 'boolean'),
  f('guest', 'relation', { target: 'custom.guest' }),
];
const all: Check[] = [
  { field: 'departs', is: 'more', other: 'arrives', message: 'Leave after you arrive' },
  { field: 'checkIn', is: 'atLeast', other: 'arrives', message: 'x' },
  { field: 'arrives', is: 'atLeast', value: '2026-01-05', message: 'x' },
  { field: 'paid', is: 'atMost', other: 'total', message: 'x' },
  { field: 'total', is: 'atLeast', value: '1500.50', message: 'x' },
  { field: 'guests', is: 'less', value: '10', message: 'x' },
  { field: 'kind', is: 'isNot', value: 'tent', message: 'x' },
  { field: 'agreed', is: 'is', value: 'true', message: 'x' },
  { field: 'guest', is: 'filled', message: 'x' },
  { field: 'kind', is: 'empty', message: 'x' },
  { field: 'guest', is: 'filled', when: [{ field: 'kind', is: 'is', value: 'tent' }], message: 'x' },
  {
    field: 'paid',
    is: 'atMost',
    other: 'total',
    when: [
      { field: 'agreed', is: 'is', value: 'false' },
      { field: 'kind', is: 'isNot', value: '), (' },
      { field: 'checkIn', is: 'more', other: 'arrives' },
    ],
    message: 'x',
  },
];

describe('checks as sentences', () => {
  it.each(['save', 'transition'] as const)('come back as they were written (%s)', (on) => {
    const model = checksModel(all, { object: 'custom.booking', name: 'Checks', on }, fields);
    expect(readChecks(model, fields)).toEqual(all);
    expect(model.days).toEqual({ checkInDay: 'checkIn' });
  });

  it('let an empty field be on save, but not before a stage', () => {
    const [c] = all;
    const formula = (on: 'save' | 'transition') =>
      checksModel(c ? [c] : [], { object: 'custom.booking', name: 'x', on }, fields).elements.at(-1)?.['formula'];
    expect(formula('save')).toBe('ISBLANK(departs) OR ISBLANK(arrives) OR departs > arrives');
    expect(formula('transition')).toBe('NOT ISBLANK(departs) AND NOT ISBLANK(arrives) AND departs > arrives');
  });

  it('are not shown for a model that says more', () => {
    const model = checksModel(all.slice(0, 1), { object: 'custom.booking', name: 'x', on: 'save' }, fields);
    const changed = model.elements.map((e) => (e.kind === 'check' ? { ...e, formula: 'guests > 2 AND departs > arrives' } : e));
    expect(readChecks({ ...model, elements: changed }, fields)).toBeUndefined();
    expect(readChecks({ ...model, emptyIsZero: ['guests'] }, fields)).toBeUndefined();
  });

  it('say what is missing, and read as people would say them', () => {
    expect(unfinished({ field: 'guests', is: 'more', message: 'x' }, fields)).toBe('Say what it is compared with');
    expect(unfinished({ field: 'guests', is: 'more', value: 'many', message: 'x' }, fields)).toBe('Say what it is compared with');
    expect(unfinished({ field: 'guests', is: 'more', value: '2', message: ' ' }, fields)).toBe('Say what people are told');
    expect(all.map((c) => checkText(c, fields)).slice(0, 8)).toEqual([
      'Departs must be after Arrives',
      'CheckIn must be on or after Arrives',
      'Arrives must be on or after 2026-01-05',
      'Paid must be at most Total',
      'Total must be at least 1500.50',
      'Guests must be less than 10',
      'Kind must not be Tent',
      'Agreed must be yes',
    ]);
    expect(checkText({ field: 'guest', is: 'filled', message: '' }, fields)).toBe('Guest must be filled in');
    const [asked, both] = all.slice(-2);
    expect(asked && checkText(asked, fields)).toBe('Guest must be filled in when Kind is Tent');
    expect(both && checkText(both, fields)).toBe(
      'Paid must be at most Total when Agreed is no and Kind is not ), ( and CheckIn is after Arrives',
    );
    expect(unfinished({ field: 'guest', is: 'filled', when: [{ field: 'kind', is: 'is' }], message: 'x' }, fields)).toBe(
      'Say what it is compared with',
    );
  });

  it('offer only comparisons and fields that fit', () => {
    expect(comparisonsFor(f('x', 'relation'))).toEqual(['filled', 'empty']);
    const [arrives] = fields;
    expect(arrives && comparable(arrives, fields).map((x) => x.key)).toEqual(['departs', 'checkIn']);
  });
});
