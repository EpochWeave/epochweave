import type { ReportBlock, ReportProps } from '@ew/shared/contracts';
import { formatMoney, formatNumber } from '@ew/ui/components';

/** What reports.run returns (ADR 0024). Amounts are exact decimal text. */
export type Cells = Readonly<Record<string, string | null>>;

export interface StatementLine {
  readonly key: string | null;
  readonly label: string;
  readonly cells: Cells;
  readonly record?: { readonly object: string; readonly id: string };
}
export interface StatementRow {
  readonly id: string;
  readonly kind: 'section' | 'total' | 'heading';
  readonly label: string;
  readonly cells: Cells;
  readonly lines: readonly StatementLine[];
}
export interface StatementResult {
  readonly kind: 'statement';
  readonly currency: string | null;
  readonly columns: readonly { readonly id: string; readonly label: string }[];
  readonly rows: readonly StatementRow[];
}
export interface Measure {
  readonly id: string;
  readonly label: string;
  readonly format: 'number' | 'money' | 'percent';
  readonly currency: string | null;
}
export interface GroupsRow {
  readonly keys: readonly (string | null)[];
  readonly labels: readonly string[];
  readonly values: Cells;
  readonly previous?: Cells;
  readonly record?: { readonly object: string; readonly id: string };
}
export interface GroupsResult {
  readonly kind: 'groups';
  readonly dimensions: readonly {
    readonly id: string;
    readonly label: string;
    readonly bucket?: string;
    readonly colors?: Readonly<Record<string, string>>;
  }[];
  readonly measures: readonly Measure[];
  readonly rows: readonly GroupsRow[];
  readonly total: { readonly values: Cells; readonly previous?: Cells };
}
export interface RecordsResult {
  readonly kind: 'records';
  readonly object: string;
  readonly columns: readonly { readonly key: string; readonly label: string; readonly type: string }[];
  readonly records: readonly {
    readonly id: string;
    readonly values: Readonly<Record<string, unknown>>;
    readonly labels: Readonly<Record<string, string>>;
  }[];
}
export type DatasetResult = GroupsResult | StatementResult | RecordsResult;

export interface ReportResult {
  readonly report: string;
  readonly name: string;
  readonly period: ReportProps['period'];
  readonly current: { readonly from?: string; readonly to: string };
  readonly previous?: { readonly from?: string; readonly to: string };
  readonly compare: 'none' | 'previous' | 'lastYear';
  readonly blocks: readonly ReportBlock[];
  readonly datasets: Readonly<Record<string, DatasetResult>>;
  /** Blocks were left out because they use fields that your role does not see. */
  readonly withheld?: true;
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

/** A measure's value as people read it: money with its currency, percentages with %, numbers grouped. */
export function formatValue(v: string | null | undefined, m: Pick<Measure, 'format' | 'currency'> | undefined, compact = false): string {
  if (v === null || v === undefined || v === '') return '—';
  if (!DECIMAL.test(v)) return v;
  if (compact) return compactValue(v, m);
  if (m?.format === 'percent') return `${formatNumber(v, undefined, { maximumFractionDigits: 1 })}%`;
  if (m?.format === 'money' && m.currency) return formatMoney({ amount: v, currency: m.currency });
  return formatNumber(v, undefined, { maximumFractionDigits: 2 });
}

/** Short form for figures and axes: KES 2.18M, 918K, 64.2%. */
export function compactValue(v: string, m: Pick<Measure, 'format' | 'currency'> | undefined): string {
  if (m?.format === 'percent') return `${formatNumber(v, undefined, { maximumFractionDigits: 1 })}%`;
  const n = formatNumber(v, undefined, { notation: 'compact', maximumFractionDigits: 2 });
  return m?.format === 'money' && m.currency ? `${m.currency} ${n}` : n;
}

/** Axis and label form: compact, no currency (the title and tooltips carry it). */
export function axisValue(v: string, m: Pick<Measure, 'format'> | undefined): string {
  if (m?.format === 'percent') return `${formatNumber(v, undefined, { maximumFractionDigits: 1 })}%`;
  return formatNumber(v, undefined, { notation: 'compact', maximumFractionDigits: 1 });
}

/** True when there is nothing to draw: no rows, or every value empty or zero. */
export function nothingToShow(g: GroupsResult, measures: readonly Measure[]): boolean {
  return g.rows.every((r) => measures.every((m) => num(r.values[m.id]) === 0));
}

/** A plain number for drawing (charts need numbers; the exact text stays for labels). */
export const num = (v: string | null | undefined): number => (v === null || v === undefined || v === '' ? 0 : Number(v));

/** The change from the comparison value, as a share; undefined when there is nothing to compare with. */
export function change(now: string | null | undefined, before: string | null | undefined): number | undefined {
  if (before === null || before === undefined || now === null || now === undefined) return undefined;
  const b = Number(before);
  if (b === 0) return undefined;
  return (Number(now) - b) / Math.abs(b);
}

/** The measures a block shows: those it names, else the dataset's first. */
export function blockMeasures(b: ReportBlock, g: GroupsResult): Measure[] {
  const named = (b.measures ?? []).map((id) => g.measures.find((m) => m.id === id)).filter((m): m is Measure => m !== undefined);
  if (named.length > 0) return named;
  const first = g.measures[0];
  return first ? [first] : [];
}

/** Rows for a chart: one per value of the first dimension, a key per measure, or per series of the second dimension. */
export function chartRows(
  g: GroupsResult,
  measures: readonly Measure[],
): { data: Record<string, string | number>[]; series: { key: string; label: string; measure: Measure }[] } {
  if (g.dimensions.length === 2) {
    const m = measures[0];
    if (!m) return { data: [], series: [] };
    const seriesKeys: string[] = [];
    const seriesLabels = new Map<string, string>();
    const byX = new Map<string, Record<string, string | number>>();
    for (const r of g.rows) {
      const x = r.labels[0] ?? '';
      const s = r.keys[1] ?? 'none';
      if (!seriesLabels.has(s)) {
        seriesKeys.push(s);
        seriesLabels.set(s, r.labels[1] ?? s);
      }
      const row = byX.get(x) ?? { label: x };
      row[`s_${s}`] = num(r.values[m.id]);
      byX.set(x, row);
    }
    return {
      data: [...byX.values()],
      series: seriesKeys.map((s) => ({ key: `s_${s}`, label: seriesLabels.get(s) ?? s, measure: m })),
    };
  }
  return {
    data: g.rows.map((r) => {
      const row: Record<string, string | number> = { label: r.labels.join(' · ') };
      for (const m of measures) {
        row[m.id] = num(r.values[m.id]);
        if (r.previous) row[`prev_${m.id}`] = num(r.previous[m.id]);
      }
      return row;
    }),
    series: measures.map((m) => ({ key: m.id, label: m.label, measure: m })),
  };
}

/** Series colours: the palette's eight, as variables the workspace, a report or a block sets. */
export const SERIES = [
  'var(--ew-chart1)',
  'var(--ew-chart2)',
  'var(--ew-chart3)',
  'var(--ew-chart4)',
  'var(--ew-chart5)',
  'var(--ew-chart6)',
  'var(--ew-chart7, #7c6f9b)',
  'var(--ew-chart8, #8f9a4a)',
];
export const HEAT = ['var(--ew-sunken)', 'var(--ew-heat1)', 'var(--ew-heat2)', 'var(--ew-heat3)', 'var(--ew-heat4)', 'var(--ew-heat5)'];

/** A block's default width (columns of twelve) by kind. */
export function defaultWidth(kind: ReportBlock['kind']): 3 | 4 | 6 | 8 | 12 {
  if (kind === 'kpi' || kind === 'gauge' || kind === 'progress') return 3;
  if (kind === 'donut' || kind === 'funnel' || kind === 'treemap') return 4;
  if (kind === 'statement' || kind === 'table' || kind === 'pivot' || kind === 'text' || kind === 'calendar') return 12;
  return 6;
}

const SPAN = {
  3: 'col-span-12 md:col-span-6 lg:col-span-3',
  4: 'col-span-12 md:col-span-6 lg:col-span-4',
  6: 'col-span-12 lg:col-span-6',
  8: 'col-span-12 lg:col-span-8',
  12: 'col-span-12',
} as const;

/** The grid classes of a block of some width. On a phone, two small figures share a row. */
export function blockSpan(width: keyof typeof SPAN, kind: ReportBlock['kind']): string {
  return kind === 'kpi' && width === 3 ? 'col-span-6 lg:col-span-3' : SPAN[width];
}

/** Human names of block kinds, for the picker and menus. */
export const KIND_LABEL: Record<ReportBlock['kind'], string> = {
  kpi: 'KPI',
  gauge: 'Gauge',
  progress: 'Progress',
  line: 'Line',
  area: 'Area',
  bar: 'Bar',
  stackedBar: 'Stacked bar',
  combo: 'Combo',
  donut: 'Donut',
  treemap: 'Treemap',
  funnel: 'Funnel',
  heatmap: 'Heatmap',
  calendar: 'Calendar',
  scatter: 'Scatter',
  waterfall: 'Waterfall',
  table: 'Table',
  pivot: 'Pivot',
  statement: 'Statement',
  text: 'Text',
};
