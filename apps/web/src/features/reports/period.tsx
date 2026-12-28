import type { ReportProps } from '@ew/shared/contracts';
import { Input, OptionSelect, formatDate } from '@ew/ui/components';
import { useMemo, type ReactElement } from 'react';
import { useSearchParams } from 'react-router';
import { useWorkspace } from '../../shared/workspace/workspace';
import { AS_OF_PRESETS, RANGE_PRESETS, asOfFor, rangeFor, todayIn } from '../../shared/format/periods';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const COMPARE = [
  { value: 'none', label: 'No comparison' },
  { value: 'previous', label: 'Previous period' },
  { value: 'lastYear', label: 'Same period last year' },
] as const;
export type Compare = (typeof COMPARE)[number]['value'];

export const describePeriod = (p: { from?: string; to: string }): string =>
  p.from !== undefined ? `${formatDate(p.from)} to ${formatDate(p.to)}` : `as of ${formatDate(p.to)}`;

/**
 * The period and comparison a report or dashboard runs for, kept in the address so a page is shared
 * as it is, and the controls that change them.
 */
export function usePeriod(props: Pick<ReportProps, 'period' | 'defaultPeriod' | 'compare'> | undefined): {
  dates: { from?: string; to: string };
  compare: Compare;
  valid: boolean;
  set: (next: Record<string, string | undefined>) => void;
  bar: (previous?: { from?: string; to: string }) => ReactElement | null;
} {
  const { settings } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const today = todayIn(settings.timeZone);
  const period = props?.period ?? 'range';
  const range = period === 'range';
  const fallback = props?.defaultPeriod ?? (range ? 'thisMonth' : 'today');
  const preset = params.get('preset') ?? (params.has('to') ? 'custom' : fallback);
  const custom = preset === 'custom';
  const dates = useMemo((): { from?: string; to: string } => {
    if (period === 'none') return { to: today };
    if (custom) {
      const to = params.get('to') ?? today;
      const from = params.get('from') ?? to;
      return range ? { from, to } : { to };
    }
    if (range) return rangeFor(RANGE_PRESETS.find((p) => p.id === preset)?.id ?? 'thisMonth', today);
    return { to: asOfFor(AS_OF_PRESETS.find((p) => p.id === preset)?.id ?? 'today', today) };
  }, [custom, params, preset, range, today, period]);
  const compare = (params.get('compare') ?? props?.compare ?? 'none') as Compare;
  const valid = DAY.test(dates.to) && (dates.from === undefined || (DAY.test(dates.from) && dates.from <= dates.to));
  const set = (next: Record<string, string | undefined>): void => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === undefined) p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  };
  const presets = range ? RANGE_PRESETS : AS_OF_PRESETS;
  const bar = (previous?: { from?: string; to: string }): ReactElement | null =>
    period === 'none' ? null : (
      <div role="group" aria-label="Period" className="flex flex-wrap items-end gap-2.5 print:hidden">
        <label className="flex flex-col gap-1 text-[12.5px] text-ink-muted">
          {range ? 'Period' : 'As of'}
          <OptionSelect
            aria-label={range ? 'Period' : 'As of'}
            value={preset}
            onValueChange={(v) => {
              set(
                v === 'custom'
                  ? { preset: v, ...(dates.from !== undefined ? { from: dates.from } : {}), to: dates.to }
                  : { preset: v, from: undefined, to: undefined },
              );
            }}
            options={[
              ...presets.map((p) => ({ value: p.id, label: p.label })),
              { value: 'custom', label: range ? 'Custom dates' : 'A date' },
            ]}
            className="w-44"
          />
        </label>
        {custom && range ? (
          <label className="flex flex-col gap-1 text-[12.5px] text-ink-muted">
            From
            <Input
              type="date"
              aria-label="From"
              value={dates.from ?? ''}
              onChange={(e) => {
                set({ from: e.target.value });
              }}
              className="w-40"
            />
          </label>
        ) : null}
        {custom ? (
          <label className="flex flex-col gap-1 text-[12.5px] text-ink-muted">
            {range ? 'To' : 'Date'}
            <Input
              type="date"
              aria-label={range ? 'To' : 'Date'}
              value={dates.to}
              onChange={(e) => {
                set({ to: e.target.value });
              }}
              className="w-40"
            />
          </label>
        ) : null}
        <label className="flex flex-col gap-1 text-[12.5px] text-ink-muted">
          Compare to
          <OptionSelect
            aria-label="Compare to"
            value={compare}
            onValueChange={(v) => {
              set({ compare: v });
            }}
            options={COMPARE.map((c) => ({
              value: c.value,
              label: !range && c.value !== 'none' ? 'A year earlier' : c.label,
            })).filter((c, i, all) => all.findIndex((x) => x.label === c.label) === i)}
            className="w-48"
          />
        </label>
        <p className="pb-2 text-[12.5px] text-ink-muted" aria-live="polite">
          {describePeriod(dates)}
          {previous ? `, compared with ${describePeriod(previous)}` : ''}
        </p>
      </div>
    );
  return { dates, compare, valid, set, bar };
}
