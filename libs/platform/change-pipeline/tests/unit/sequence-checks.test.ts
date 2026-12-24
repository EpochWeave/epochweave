import { describe, expect, it } from 'vitest';
import type { ResolvedComponent } from '@ew/platform/layering';
import { propsIssues, referenceIssues } from '../../src/domain/checks';

const c = (id: string, type: ResolvedComponent['type'], props: Record<string, unknown>): [string, ResolvedComponent] => [
  id,
  { id, type, props, ownership: {}, definedBy: 'test', propSources: {} },
];
const field = (key: string, type = 'text', extra: Record<string, unknown> = {}) =>
  c(`field:t.entry.${key}`, 'field', { object: 't.entry', key, type, label: key, ...extra });
const base = [
  c('object:t.entry', 'object', { key: 't.entry', labelSingular: 'Entry', labelPlural: 'Entries' }),
  field('journalCode'),
  field('date', 'date'),
  field('memo', 'longText'),
  c('flow:t.entry', 'flow', {
    object: 't.entry',
    field: 'status',
    name: 'Entry',
    initial: 'draft',
    states: { draft: {}, posted: { lock: true } },
  }),
];
const codes = (issues: { code: string; message: string }[]) => issues.map((i) => `${i.code}: ${i.message}`);

describe('sequence checks (ADR 0021)', () => {
  it('accept a yearly number per journal, given on posting', () => {
    const all = new Map([
      ...base,
      field('number', 'text', { sequence: { pattern: '{journalCode}-{YYYY}-{####}', on: 'posted', date: 'date' } }),
    ]);
    expect(referenceIssues(all)).toEqual([]);
    expect(propsIssues(all)).toEqual([]);
  });

  it('refuse a pattern without exactly one number', () => {
    for (const pattern of ['INV-{YYYY}', 'A{#}-{##}']) {
      const all = new Map([...base, field('number', 'text', { sequence: { pattern, on: 'create' } })]);
      expect(codes(propsIssues(all)).join('\n')).toMatch(/exactly one number/);
    }
  });

  it('refuse unknown tokens, a non-date date, an unknown state and a non-text field', () => {
    const all = new Map([
      ...base,
      field('number', 'integer', { sequence: { pattern: '{branch}-{number}-{#####}', on: 'approved', date: 'memo' } }),
    ]);
    expect(codes(referenceIssues(all))).toEqual([
      'INVALID_PROPS: field:t.entry.number: only a text field can be numbered by a sequence',
      'INVALID_PROPS: field:t.entry.number: the pattern uses {branch}, which t.entry does not have',
      'INVALID_PROPS: field:t.entry.number: the pattern cannot use the numbered field itself',
      'INVALID_PROPS: field:t.entry.number: its date "memo" is not a date field of t.entry',
      'INVALID_PROPS: field:t.entry.number: it is given in state "approved", which no flow of t.entry has',
    ]);
  });
});
