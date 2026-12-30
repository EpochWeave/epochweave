import type { FieldProps, GroupsDataset, ReportBlock, ReportProps } from '@ew/shared/contracts';
import { keyFromLabel } from '../../../shared/metadata/changes';
import { inSentence } from '../../../shared/format/values';
import type { WorkspaceMeta } from '../../../shared/metadata/metadata';

/** Figures as people ask for them: what of which records, split by what, over which dates. */
export interface Figures {
  readonly object: string;
  readonly op: 'count' | 'sum' | 'avg';
  /** What is added up or averaged; none when records are counted. */
  readonly field?: string;
  /** A field each group has the same of, or a date split by `bucket`. */
  readonly by?: string;
  readonly bucket?: 'day' | 'week' | 'month' | 'year';
  /** The date that puts a record in the report's period. */
  readonly date?: string;
}

const SPLITS: ReadonlySet<FieldProps['type']> = new Set(['select', 'status', 'relation', 'person', 'boolean', 'text']);
const NUMBERS: ReadonlySet<FieldProps['type']> = new Set(['integer', 'decimal', 'money']);
const DATES: ReadonlySet<FieldProps['type']> = new Set(['date', 'datetime']);

const of = (meta: WorkspaceMeta, object: string, types: ReadonlySet<FieldProps['type']>): FieldProps[] =>
  meta
    .fields(object)
    .map((f) => f.props)
    .filter((f) => types.has(f.type));
export const numbersOf = (meta: WorkspaceMeta, object: string): FieldProps[] => of(meta, object, NUMBERS);
export const splitsOf = (meta: WorkspaceMeta, object: string): FieldProps[] =>
  of(meta, object, SPLITS).filter((f) => f.type !== 'text' || f.key !== meta.titleField(object)?.props.key);
export const datesOf = (meta: WorkspaceMeta, object: string): FieldProps[] => of(meta, object, DATES);

/** What a figure is called: "Total rate", and just "Total" for a field already called that. */
export const measureName = (op: 'sum' | 'avg', label: string): string =>
  op === 'avg' ? `Average ${inSentence(label)}` : /^total\b/i.test(label) ? label : `Total ${inSentence(label)}`;

/** "Total rate by stage". */
export function figuresName(meta: WorkspaceMeta, f: Figures): string {
  const many = meta.object(f.object)?.props.labelPlural ?? f.object;
  const label = (key: string): string => meta.field(f.object, key)?.props.label ?? key;
  const what = f.op === 'count' || f.field === undefined ? many : measureName(f.op, label(f.field));
  if (f.by === undefined) return what;
  return `${what} by ${f.bucket !== undefined ? f.bucket : inSentence(label(f.by))}`;
}

/** A report with these figures added: their total, a chart of the split, and the numbers under it. */
export function withFigures(meta: WorkspaceMeta, report: ReportProps, f: Figures): ReportProps {
  const free = (base: string, taken: (k: string) => boolean): string => {
    let key = base;
    for (let n = 2; taken(key); n += 1) key = `${base}${String(n)}`;
    return key;
  };
  const whole = figuresName(meta, { object: f.object, op: f.op, ...(f.field !== undefined ? { field: f.field } : {}) });
  const measure = { id: f.op === 'count' ? 'count' : 'amount', label: whole, op: f.op, ...(f.op !== 'count' ? { field: f.field } : {}) };
  const base: GroupsDataset = { kind: 'groups', object: f.object, measures: [measure], ...(f.date !== undefined ? { date: f.date } : {}) };
  const total = free((keyFromLabel(whole) || 'figures').slice(0, 30), (k) => k in report.datasets);
  const datasets: ReportProps['datasets'] = { ...report.datasets, [total]: base };
  const blockId = (id: string): string => free(id, (k) => report.elements.some((b) => b.id === k));
  const blocks: ReportBlock[] = [{ id: blockId(`${total}Total`), kind: 'kpi', title: whole, dataset: total, width: 4 }];
  if (f.by !== undefined) {
    const split = free(`${total}Split`, (k) => k in datasets);
    datasets[split] = {
      ...base,
      dimensions: [
        {
          id: 'by',
          field: f.by,
          label: meta.field(f.object, f.by)?.props.label ?? f.by,
          ...(f.bucket !== undefined ? { bucket: f.bucket } : {}),
        },
      ],
      ...(f.bucket === undefined
        ? // An average of the rest cannot be made from the averages, so only sums and counts get an Other row.
          { sort: { by: measure.id, direction: 'desc' as const }, top: 20, ...(f.op !== 'avg' ? { other: true } : {}) }
        : {}),
    };
    const title = figuresName(meta, f);
    blocks.push(
      { id: blockId(`${split}Chart`), kind: f.bucket !== undefined ? 'line' : 'bar', title, dataset: split, width: 8 },
      { id: blockId(`${split}Table`), kind: 'table', title: `${title}, in numbers`, dataset: split, width: 12 },
    );
  }
  return { ...report, datasets, elements: [...report.elements, ...blocks] };
}

/** A report of one set of figures, to start from. */
export function newReport(meta: WorkspaceMeta, name: string, f: Figures): ReportProps {
  const dated = f.date !== undefined;
  return withFigures(
    meta,
    { name, period: dated ? 'range' : 'none', ...(dated ? { defaultPeriod: 'thisYear' as const } : {}), datasets: {}, elements: [] },
    f,
  );
}
