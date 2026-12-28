import type { ReportBlock } from '@ew/shared/contracts';
import { createContext, useContext, type CSSProperties } from 'react';
import { heatSteps } from '../../../shared/ui/palette';
import { SERIES } from '../domain/result';

export const CHART_KINDS = new Set<ReportBlock['kind']>([
  'line',
  'area',
  'bar',
  'stackedBar',
  'combo',
  'donut',
  'treemap',
  'funnel',
  'heatmap',
  'calendar',
  'scatter',
  'waterfall',
]);

/**
 * The colour of a series or a category: a pinned value's colour, a choice's own colour (so "Paid"
 * looks the same everywhere), else the palette's colours in order.
 */
export type ColourOf = (label: string, key: string | null, i: number) => string;
export const seriesColour = (i: number): string => SERIES[i % SERIES.length] ?? 'var(--ew-chart1)';
export const ColourContext = createContext<ColourOf>((_l, _k, i) => seriesColour(i));
export const useColour = (): ColourOf => useContext(ColourContext);

/** Block colours as variables: series in order, or the low, (middle) and high of a heat scale. */
export function blockVars(block: ReportBlock): CSSProperties | undefined {
  const c = block.colors;
  if (!c || c.length === 0) return undefined;
  if (block.kind === 'heatmap' || block.kind === 'calendar') {
    const lo = c[0] ?? '#ffffff';
    const hi = c[c.length - 1] ?? lo;
    return Object.fromEntries(heatSteps([lo, hi]).map((x, i) => [`--ew-heat${String(i + 1)}`, x]));
  }
  return Object.fromEntries(c.map((x, i) => [`--ew-chart${String(i + 1)}`, x]));
}
