import { describe, expect, it } from 'vitest';
import type { FieldProps, ObjectProps } from '@ew/shared/contracts';
import { capacityOf, desiredTables, shortageError, takesMore, type CapacityModel, type ObjectModel } from '../../src';

const objects: ObjectProps[] = [
  { key: 't.room', labelSingular: 'Room', labelPlural: 'Rooms', titleField: 'name' },
  { key: 't.stay', labelSingular: 'Stay', labelPlural: 'Stays' },
  {
    key: 't.night',
    labelSingular: 'Night',
    labelPlural: 'Nights',
    capacity: {
      resource: 'room',
      quantity: 'beds',
      from: 'stay.start',
      to: 'stay.end',
      limit: 'beds',
      while: { field: 'stay.status', in: ['booked', 'in'] },
      openWhile: ['in'],
    },
  },
];
const fields: FieldProps[] = [
  { object: 't.room', key: 'name', type: 'text', label: 'Name' },
  { object: 't.room', key: 'beds', type: 'integer', label: 'Beds' },
  { object: 't.stay', key: 'start', type: 'date', label: 'Start' },
  { object: 't.stay', key: 'end', type: 'date', label: 'End' },
  { object: 't.stay', key: 'status', type: 'status', label: 'Status' },
  { object: 't.night', key: 'room', type: 'relation', label: 'Room', target: 't.room' },
  { object: 't.night', key: 'stay', type: 'relation', label: 'Stay', target: 't.stay', parent: true },
  { object: 't.night', key: 'beds', type: 'integer', label: 'Beds' },
];
const tables = desiredTables(objects, fields);
const models = new Map<string, ObjectModel>(
  objects.flatMap((object) => {
    const table = tables.find((x) => x.object === object.key);
    return table ? [[object.key, { object, fields: fields.filter((f) => f.object === object.key), table }] as const] : [];
  }),
);
const model = (all = models): CapacityModel | undefined => {
  const holder = models.get('t.night');
  return holder && capacityOf(all, holder);
};
const c = model();
if (!c) throw new Error('no capacity');

describe('whether a save takes more (ADR 0049)', () => {
  const stay = { start: '2027-01-03', end: '2027-01-05', status: 'booked' };
  const night = { room: 'r1', stay: 's1', beds: 2 };
  it.each([
    ['a stay that is only asked for', null, { ...stay, status: 'asked' }, false],
    ['a stay that is booked now', { ...stay, status: 'asked' }, stay, true],
    ['a stay that is let go', stay, { ...stay, status: 'gone' }, false],
    ['a guest who arrives', stay, { ...stay, status: 'in' }, false],
    ['a day earlier', stay, { ...stay, start: '2027-01-02' }, true],
    ['a day later', stay, { ...stay, end: '2027-01-06' }, true],
    ['a shorter stay', stay, { ...stay, start: '2027-01-04' }, false],
    ['no last day any more', stay, { ...stay, end: null }, true],
  ])('the record it is part of: %s', (_, before, after, expected) => {
    expect(takesMore(c, 'parent', before, after)).toBe(expected);
  });
  it.each([
    ['a new record', null, night, true],
    ['more of it', night, { ...night, beds: 3 }, true],
    ['less of it', night, { ...night, beds: 1 }, false],
    ['another resource', night, { ...night, room: 'r2' }, true],
    ['another stay', night, { ...night, stay: 's2' }, true],
    ['nothing that matters', night, { ...night, note: 'x' }, false],
  ])('the record itself: %s', (_, before, after, expected) => {
    expect(takesMore(c, 'holder', before, after)).toBe(expected);
  });
});

describe('the refusal', () => {
  const short = { resource: 'r1', title: 'Dormitory', limit: 8, free: 2, wanted: 3 };
  it('says what is short, by how much and when', () => {
    expect(shortageError(c, { from: '2027-01-03', to: '2027-01-05' }, [short], 'Africa/Nairobi').message).toBe(
      'Dormitory: 3 wanted, 2 of 8 free from 3 Jan 2027 to 5 Jan 2027',
    );
    expect(shortageError(c, { from: '2027-01-03', to: '2027-01-03' }, [{ ...short, free: -1 }, short], 'UTC').message).toBe(
      'Dormitory: 3 wanted, none of 8 free on 3 Jan 2027 (and 1 more)',
    );
    expect(shortageError(c, { from: '2027-01-03', to: null }, [{ ...short, title: '' }], 'UTC').message).toBe(
      'Room: 3 wanted, 2 of 8 free from 3 Jan 2027',
    );
  });
  it('names times on the clock of the workspace', () => {
    expect(
      shortageError({ ...c, timed: true }, { from: '2027-01-03T06:00:00Z', to: '2027-01-03T08:00:00Z' }, [short], 'Africa/Nairobi').message,
    ).toBe('Dormitory: 3 wanted, 2 of 8 free from 3 Jan 2027, 09:00 to 3 Jan 2027, 11:00');
  });
});

it('has no capacity when what it takes from is gone', () => {
  expect(model(new Map([...models].filter(([k]) => k !== 't.room')))).toBeUndefined();
});
