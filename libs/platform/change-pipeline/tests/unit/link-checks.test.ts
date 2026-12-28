import { describe, expect, it } from 'vitest';
import type { ResolvedComponent } from '@ew/platform/layering';
import { linkIssues } from '../../src/domain/link-checks';

const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const field = (object: string, key: string, type: string, extra: Record<string, unknown> = {}) =>
  c(`field:t.${object}.${key}`, 'field', { object: `t.${object}`, key, type, label: key, ...extra });
const CAPACITY = {
  resource: 'room',
  quantity: 'beds',
  from: 'stay.start',
  to: 'stay.end',
  limit: 'beds',
  while: { field: 'stay.status', in: ['booked', 'in'] },
  openWhile: ['in'],
};
const problems = (capacity: Record<string, unknown>, ...more: [string, ResolvedComponent][]): string[] =>
  linkIssues(
    new Map([
      c('object:t.room', 'object', { key: 't.room' }),
      c('object:t.stay', 'object', { key: 't.stay' }),
      c('object:t.night', 'object', { key: 't.night', capacity: { ...CAPACITY, ...capacity } }),
      field('room', 'name', 'text'),
      field('room', 'beds', 'integer'),
      field('room', 'price', 'money'),
      field('stay', 'start', 'date'),
      field('stay', 'end', 'date'),
      field('stay', 'arrived', 'datetime'),
      field('stay', 'status', 'status'),
      field('night', 'room', 'relation', { target: 't.room' }),
      field('night', 'stay', 'relation', { target: 't.stay', parent: true }),
      field('night', 'beds', 'integer'),
      field('night', 'notes', 'text'),
      ...more,
    ]),
  ).map((i) => i.message);

describe('capacity checks (ADR 0049)', () => {
  it('accept a period and a status one link away', () => {
    expect(problems({})).toEqual([]);
  });
  it.each([
    ['a resource that is no link', { resource: 'notes' }, 'object:t.night takes from "notes", which is not a link of t.night'],
    ['a limit that is no number', { limit: 'name' }, 'object:t.night has its limit in "name", which is not a number of t.room'],
    ['a quantity that is no number', { quantity: 'notes' }, 'object:t.night takes "notes", which is not a number of t.night'],
    [
      'a date with a date-time',
      { to: 'stay.arrived' },
      'object:t.night needs a period from "stay.start" to "stay.arrived": two dates, or two date-times',
    ],
    ['two different links', { to: 'room.name' }, 'object:t.night reads its period and status through different links; use one'],
    [
      'a status that is text',
      { while: { field: 'notes', in: ['booked', 'in'] } },
      'object:t.night counts by "notes", which is not a status or a choice',
    ],
    ['staying open without counting', { openWhile: ['gone'] }, 'object:t.night stays open in a status in which it does not count'],
  ])('refuse %s', (_, capacity, message) => {
    expect(problems(capacity)).toContain(message);
  });
});

describe('fields filled from a link (ADR 0050)', () => {
  it('accept a field of the same type', () => {
    expect(problems({}, field('night', 'price', 'money', { fillFrom: 'room.price' }))).toEqual([]);
  });
  it('refuse no link, a missing field and another type', () => {
    expect(problems({}, field('night', 'price', 'money', { fillFrom: 'notes.price' }))).toEqual([
      'field:t.night.price is filled through "notes", which is not a link of t.night',
    ]);
    expect(problems({}, field('night', 'price', 'money', { fillFrom: 'room.cost' }))).toEqual([
      'field:t.night.price is filled from "cost", which t.room does not have',
    ]);
    expect(problems({}, field('night', 'price', 'money', { fillFrom: 'room.name' }))).toEqual([
      'field:t.night.price holds money, and "name" of t.room holds text',
    ]);
  });
});
