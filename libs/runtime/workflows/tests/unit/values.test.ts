import { describe, expect, it } from 'vitest';
import { addDuration, stableUuid } from '../../src';
import { resolveValue } from '../../src/domain/values';

describe('workflow values', () => {
  it('stable ids are UUIDs, equal for equal parts and different otherwise', () => {
    const a = stableUuid('run-1', 'step');
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(stableUuid('run-1', 'step')).toBe(a);
    expect(stableUuid('run-1', 'step2')).not.toBe(a);
    expect(stableUuid('run-1s', 'tep')).not.toBe(a);
  });

  it('adds ISO durations', () => {
    const t = new Date('2026-01-31T10:00:00Z');
    expect(addDuration(t, 'P1DT2H30M').toISOString()).toBe('2026-02-01T12:30:00.000Z');
    expect(addDuration(t, 'PT45S').toISOString()).toBe('2026-01-31T10:00:45.000Z');
    expect(() => addDuration(t, '1 day')).toThrow();
  });

  it('replaces every formula inside a value', async () => {
    const out = await resolveValue({ a: { $formula: 'x' }, b: [1, { $formula: 'y' }], c: { d: 'plain' } }, (f) =>
      Promise.resolve(`<${f}>`),
    );
    expect(out).toEqual({ a: '<x>', b: [1, '<y>'], c: { d: 'plain' } });
  });
});
