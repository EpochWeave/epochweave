import { describe, expect, it } from 'vitest';
import type { ResolvedComponent } from '@ew/platform/layering';
import { sampleIssues } from '../../src/domain/sample-checks';

const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const field = (object: string, key: string, type: string, extra: Record<string, unknown> = {}) =>
  c(`field:${object}.${key}`, 'field', { object, key, type, label: key, ...extra });
const base = [
  c('object:t.person', 'object', { key: 't.person', labelSingular: 'Person', labelPlural: 'People' }),
  field('t.person', 'name', 'text', { required: true }),
  field('t.person', 'email', 'email'),
  c('object:t.job', 'object', { key: 't.job', labelSingular: 'Job', labelPlural: 'Jobs' }),
  field('t.job', 'person', 'relation', { target: 't.person' }),
  field('t.job', 'day', 'date'),
  field('t.job', 'start', 'datetime'),
  field('t.job', 'number', 'text', { sequence: { pattern: 'J-{###}', on: 'create' } }),
  field('t.job', 'kind', 'select', { options: [{ id: 'repair', label: 'Repair' }] }),
  field('t.job', 'total', 'money'),
  field('t.job', 'status', 'status'),
  c('model:t.total', 'model', {
    name: 'Total',
    object: 't.job',
    purpose: 'calculation',
    on: 'save',
    elements: [{ id: 'v', kind: 'value', name: 'total', formula: 'NULL' }],
  }),
  c('flow:t.job', 'flow', {
    object: 't.job',
    name: 'Job',
    initial: 'open',
    states: { open: { on: { finish: { target: 'done' } } }, done: { on: { reopen: { target: 'open' } } } },
  }),
];
const messages = (...elements: Record<string, unknown>[]): string[] =>
  sampleIssues(new Map([...base, c('sample:t.demo', 'sample', { name: 'Demo', elements })])).map((i) =>
    i.message.replace('sample:t.demo: ', ''),
  );
const person = { id: 'p', object: 't.person', values: { name: 'Amina', email: 'amina@example.com' } };

describe('sample checks', () => {
  it('accepts linked records, relative days, status changes and later changes', () => {
    expect(
      messages(
        person,
        {
          id: 'j',
          object: 't.job',
          values: { person: { $ref: 'p' }, day: { $day: -3 }, start: { $day: 0, $time: '09:30' }, kind: 'repair' },
          events: ['finish', 'reopen'],
        },
        { id: 'j2', change: 'j', values: { day: { $day: 1 } }, events: ['finish'] },
      ),
    ).toEqual([]);
  });

  it.each([
    [{ id: 'x', object: 't.ghost' }, '"x" is a record of "t.ghost", which does not exist'],
    [{ id: 'x', object: 't.person' }, '"x" needs "name"'],
    [{ id: 'x', object: 't.job', values: { colour: 'red' } }, '"x" fills "colour", which the object does not have'],
    [{ id: 'x', object: 't.job', values: { total: null } }, '"x" fills "total", which is calculated'],
    [{ id: 'x', object: 't.job', values: { number: 'J-1' } }, '"x" fills "number", which the platform numbers'],
    [{ id: 'x', object: 't.job', values: { status: 'done' } }, '"x" sets "status"; use "events" for status changes'],
    [{ id: 'x', object: 't.job', values: { kind: 'sale' } }, '"x" chooses "sale", which is not an option in "kind"'],
    [
      { id: 'x', object: 't.job', values: { person: 'someone' } },
      '"x" needs a reference to an earlier element ({ "$ref": "…" }) in "person"',
    ],
    [
      { id: 'x', object: 't.job', values: { person: { $ref: 'later' } } },
      '"x" refers to "later", which no earlier element makes in "person"',
    ],
    [{ id: 'x', object: 't.job', values: { day: { $day: 1, $time: '08:00' } } }, '"x" has a time, but it is only a date in "day"'],
    [{ id: 'x', object: 't.job', values: { start: { $day: 1 } } }, '"x" needs a time of day ("$time") in "start"'],
    [{ id: 'x', object: 't.job', events: ['finish', 'finish'] }, '"x" makes the status change "finish", which is not possible from done'],
    [{ id: 'x', change: 'nobody' }, '"x" changes "nobody", which no earlier element makes'],
    [
      { id: 'x', object: 't.person', values: { name: 'Real', email: 'someone@gmail.com' } },
      '"x" needs an address at example.com in "email"',
    ],
  ])('refuses %o', (element, message) => {
    expect(messages(element)).toEqual([message]);
  });

  it('refuses a link to a record of another object, whatever the order in the file', () => {
    const job = { id: 'j', object: 't.job', position: 2 };
    const wrong = { id: 'k', object: 't.job', values: { person: { $ref: 'j' } }, position: 3 };
    expect(messages(wrong, job)).toEqual(['"k" refers to a record of t.job, not t.person in "person"']);
  });

  it('refuses more records than a workspace takes', () => {
    const many = (name: string) =>
      c(`sample:t.${name}`, 'sample', {
        name,
        elements: Array.from({ length: 500 }, (_, i) => ({ id: `p${String(i)}`, object: 't.person', values: { name: 'P' } })),
      });
    const issues = sampleIssues(new Map([...base, ...['a', 'b', 'c', 'd', 'e'].map(many)]));
    expect(issues.map((i) => i.message)).toEqual(['The samples hold 2500 records together; a workspace takes at most 2000']);
  });
});
