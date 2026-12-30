import { describe, expect, it } from 'vitest';
import { reportPropsSchema } from '@ew/shared/contracts';
import { figuresName, measureName, newReport, splitsOf, withFigures } from '../src/features/reports/domain/figures';
import { WorkspaceMeta, type ResolvedMetadata } from '../src/shared/metadata/metadata';

const STAY = 'custom.stay';
const field = (key: string, type: string, label: string) => ({
  type: 'field',
  id: `field:${STAY}.${key}`,
  props: { object: STAY, key, type, label },
});
const meta = new WorkspaceMeta({
  version: 1,
  modules: [],
  tenantEntries: [],
  components: [
    { type: 'object', id: `object:${STAY}`, props: { key: STAY, labelSingular: 'Stay', labelPlural: 'Stays', titleField: 'name' } },
    field('name', 'text', 'Name'),
    field('town', 'text', 'Town'),
    field('kind', 'select', 'Kind'),
    field('rate', 'money', 'Rate'),
    field('arrives', 'date', 'Arrives'),
  ].map((c) => ({ ...c, definedBy: 'tenant', propSources: {}, ownership: {} })),
} as unknown as ResolvedMetadata);

describe('figures for a new report', () => {
  it('are a total, a chart and its numbers, in a report the platform takes', () => {
    const r = newReport(meta, 'Stays', { object: STAY, op: 'sum', field: 'rate', by: 'arrives', bucket: 'month', date: 'arrives' });
    expect(reportPropsSchema.safeParse(r).success).toBe(true);
    expect(r).toMatchObject({ period: 'range', defaultPeriod: 'thisYear' });
    expect(r.elements.map((b) => [b.kind, b.title])).toEqual([
      ['kpi', 'Total rate'],
      ['line', 'Total rate by month'],
      ['table', 'Total rate by month, in numbers'],
    ]);
    for (const b of r.elements) expect(r.datasets[b.dataset ?? '']).toMatchObject({ object: STAY, date: 'arrives' });
  });

  it('can be added again and again, each with a name of its own', () => {
    const once = newReport(meta, 'Stays', { object: STAY, op: 'count', by: 'kind' });
    const twice = withFigures(meta, once, { object: STAY, op: 'count', by: 'town' });
    expect(once.period).toBe('none');
    expect(Object.keys(twice.datasets)).toHaveLength(4);
    expect(new Set(twice.elements.map((b) => b.id)).size).toBe(6);
    expect(reportPropsSchema.safeParse(twice).success).toBe(true);
  });

  it('add what a chart has no room for into one row, so the rows still come to the total', () => {
    const split = (op: 'sum' | 'avg') =>
      Object.values(newReport(meta, 'Stays', { object: STAY, op, field: 'rate', by: 'town' }).datasets).find((d) => 'dimensions' in d);
    expect(split('sum')).toMatchObject({ top: 20, other: true });
    expect(split('avg')).not.toHaveProperty('other');
  });

  it('are called what people would say', () => {
    expect(measureName('sum', 'Rate')).toBe('Total rate');
    expect(measureName('sum', 'Total')).toBe('Total');
    expect(measureName('avg', 'VAT')).toBe('Average VAT');
  });

  it('split by what groups share, never by the name of each record', () => {
    expect(splitsOf(meta, STAY).map((f) => f.key)).toEqual(['town', 'kind']);
    expect(figuresName(meta, { object: STAY, op: 'count', by: 'kind' })).toBe('Stays by kind');
  });
});
