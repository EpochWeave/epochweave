import { describe, expect, it } from 'vitest';
import { closure, type SampleRow } from '../../src/domain/sample-use';

const row = (id: string, ...links: { id: string; parent?: boolean }[]): [string, SampleRow] => [
  id,
  { id, object: 'x', title: id, links: links.map((l) => ({ id: l.id, object: 'x', parent: l.parent === true })) },
];

describe('the sample records to keep', () => {
  it('are the used ones, what they link to, and the lines of each, and nothing else', () => {
    const rows = new Map([
      row('customer'),
      row('other customer'),
      row('item'),
      row('booking', { id: 'customer' }),
      row('line', { id: 'booking', parent: true }, { id: 'item' }),
      row('other booking', { id: 'customer' }),
    ]);
    const kept = (...used: string[]) =>
      closure(rows, new Set(used))
        .map((r) => r.id)
        .sort();
    expect(kept('booking')).toEqual(['booking', 'customer', 'item', 'line']);
    expect(kept('customer')).toEqual(['customer']);
    expect(kept()).toEqual([]);
  });

  it('ends when records link to each other', () => {
    const rows = new Map([row('a', { id: 'b' }), row('b', { id: 'a' })]);
    expect(closure(rows, new Set(['a']))).toHaveLength(2);
  });
});
