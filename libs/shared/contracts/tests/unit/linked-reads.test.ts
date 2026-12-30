import { describe, expect, it } from 'vitest';
import { linkedReads } from '../../src';

const FIELDS: Record<string, { key: string; type: 'relation' | 'text'; target?: string }[]> = {
  'a.job': [
    { key: 'title', type: 'text' },
    { key: 'car', type: 'relation', target: 'a.car' },
  ],
  'a.car': [
    { key: 'plate', type: 'text' },
    { key: 'owner', type: 'relation', target: 'a.person' },
  ],
  'a.person': [
    { key: 'phone', type: 'text' },
    { key: 'knows', type: 'relation', target: 'a.person' },
  ],
};
const read = (formula: string) => linkedReads(formula, { record: 'a.job', item: 'a.job' }, (o) => FIELDS[o] ?? []);

describe('linked records in a formula', () => {
  it('become variables of their own, read in order, once each', () => {
    const r = read('record.car.plate & record.car.owner.phone & record.car');
    expect(r.formula).toBe('record__car.plate & record__car__owner.phone & record.car');
    expect(r.reads).toEqual([
      { name: 'record__car', from: 'record', link: 'car', object: 'a.car' },
      { name: 'record__car__owner', from: 'record__car', link: 'owner', object: 'a.person' },
    ]);
  });

  it('leaves text, other variables, functions and their items as they are', () => {
    for (const f of [
      '"record.car.plate"',
      '"a \\" record.car.plate"',
      'today.car.plate',
      'my.record.car.plate',
      'record.title',
      'MAP(jobs, item => item.car.plate)',
      'REDUCE(jobs, 0, (sum, item) => sum + item.car.plate)',
      'constructor.car.plate',
    ])
      expect(read(f)).toEqual({ formula: f, reads: [] });
  });

  it('follows three links at most', () => {
    expect(read('record.car.owner.knows.knows.phone').formula).toBe('record__car__owner__knows.knows.phone');
  });
});
