import { describe, expect, it } from 'vitest';
import { flowPropsSchema, startingValue } from '@ew/shared/contracts';
import { freeQuestion, takesNow } from '../src/features/records/page/free';
import { stagesOf, type FlowInfo } from '../src/shared/metadata/metadata';
import { blockSpan } from '../src/features/reports/domain/result';

const capacity = {
  resource: 'room',
  from: 'stay.start',
  to: 'stay.end',
  limit: 'beds',
  while: { field: 'stay.status', in: ['booked', 'in'] },
  openWhile: ['in'],
};
const stay = (values: Record<string, unknown>) => ({ id: 's1', values });

describe('asking what is free for the lines of a record', () => {
  const dates = { start: '2027-01-03', end: '2027-01-05' };
  it('asks once for each thing, in the period of the record, without what it takes itself', () => {
    expect(freeQuestion('t.night', capacity, 'stay', stay(dates), ['r2', 'r1', 'r2', undefined, ''])).toEqual({
      object: 't.night',
      resources: ['r1', 'r2'],
      from: '2027-01-03',
      to: '2027-01-05',
      without: 's1',
    });
  });
  it.each([
    ['nothing runs out', undefined, 'stay', dates, ['r1']],
    ['the period is not known yet', capacity, 'stay', { start: '2027-01-03' }, ['r1']],
    ['the period is upside down', capacity, 'stay', { start: '2027-01-05', end: '2027-01-03' }, ['r1']],
    ['the period is on another record', capacity, 'guest', dates, ['r1']],
    ['nothing is picked', capacity, 'stay', dates, []],
  ])('does not ask when %s', (_, c, via, values, picked) => {
    expect(freeQuestion('t.night', c, via, stay(values), picked)).toBeUndefined();
  });
  it('knows when a record takes its things until its last day', () => {
    expect(['asked', 'booked', 'in'].map((status) => takesNow(capacity, { status }))).toEqual([false, true, false]);
    expect(takesNow(undefined, {})).toBe(false);
  });
});

describe('the stages of a record', () => {
  const flow: FlowInfo = {
    id: 'flow:t.stay',
    type: 'flow',
    ownership: {},
    definedBy: 'test',
    propSources: {},
    props: flowPropsSchema.parse({
      object: 't.stay',
      field: 'status',
      name: 'Stay',
      initial: 'asked',
      states: {
        asked: { on: { book: { target: 'booked' }, drop: { target: 'dropped' } } },
        booked: { on: { arrive: { target: 'in' }, drop: { target: 'dropped' } } },
        in: { on: { leave: { target: 'left' } } },
        left: { type: 'final' },
        dropped: { type: 'final' },
      },
    }),
  };
  it.each([
    ['asked', ['asked', 'booked', 'in', 'dropped', 'left']],
    ['in', ['asked', 'booked', 'in', 'left']],
    ['dropped', ['asked', 'booked', 'in', 'dropped']],
    [undefined, ['asked', 'booked', 'in', 'dropped', 'left']],
  ])('in %s are those it had and can still reach', (current, expected) => {
    expect(stagesOf(flow, current).map((s) => s.key)).toEqual(expected);
  });
});

it('a date starts as today when its default says so', () => {
  expect(startingValue({ type: 'date', defaultValue: 'today' }, '2027-01-04')).toBe('2027-01-04');
  expect(startingValue({ type: 'text', defaultValue: 'today' }, '2027-01-04')).toBe('today');
  expect(startingValue({ type: 'date' }, '2027-01-04')).toBeUndefined();
});

it('two small figures share a row of a phone', () => {
  expect(blockSpan(3, 'kpi')).toContain('col-span-6');
  expect(blockSpan(3, 'donut')).toMatch(/^col-span-12/);
});
