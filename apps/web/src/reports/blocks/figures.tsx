import type { ReportBlock } from '@ew/shared/contracts';
import { cn, formatNumber } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { change, compactValue, formatValue, num, type GroupsResult, type Measure } from '../result';

export function Delta({
  now,
  before,
  lowerIsBetter,
}: {
  now: string | null | undefined;
  before: string | null | undefined;
  lowerIsBetter?: boolean;
}): ReactElement | null {
  const c = change(now, before);
  if (c === undefined) return null;
  const up = c > 0;
  const good = c === 0 ? undefined : up !== (lowerIsBetter === true);
  return (
    <span
      className={cn(
        'font-medium',
        good === true && 'text-settled',
        good === false && 'text-attention',
        good === undefined && 'text-ink-muted',
      )}
    >
      {c === 0 ? '±' : up ? '▲' : '▼'} {formatNumber(Math.abs(c * 100).toFixed(1))}%
    </span>
  );
}

function Spark({ points, color = 'var(--ew-chart1)' }: { points: readonly number[]; color?: string }): ReactElement | null {
  if (points.length < 2) return null;
  const max = Math.max(...points);
  const min = Math.min(...points);
  const span = max - min || 1;
  const d = points.map((p, i) => `${((i / (points.length - 1)) * 120).toFixed(1)},${(28 - ((p - min) / span) * 24).toFixed(1)}`).join(' ');
  return (
    <svg aria-hidden width="96" height="30" viewBox="0 0 120 32" preserveAspectRatio="none" className="shrink-0">
      <polyline points={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Kpi({ block, result, measure }: { block: ReportBlock; result: GroupsResult; measure: Measure | undefined }): ReactElement {
  if (!measure) return <p className="text-sm text-ink-muted">No measure.</p>;
  const now = result.total.values[measure.id] ?? null;
  const before = result.total.previous?.[measure.id];
  const points = block.options?.trend === true ? result.rows.map((r) => num(r.values[measure.id])) : [];
  const target = targetOf(block, result);
  const note =
    block.options?.compare !== false && before !== undefined && (before === null || num(before) === 0) ? (
      <span className="text-ink-muted">Nothing in the period compared</span>
    ) : block.options?.compare !== false && before !== undefined ? (
      <span>
        <Delta
          now={now}
          before={before}
          {...(block.options?.lowerIsBetter !== undefined ? { lowerIsBetter: block.options.lowerIsBetter } : {})}
        />{' '}
        <span className="text-ink-muted">vs {compactValue(before ?? '0', measure)}</span>
      </span>
    ) : target !== undefined ? (
      <span className="text-ink-muted">
        {Math.round((num(now) / (target || 1)) * 100)}% of {compactValue(String(target), measure)}
      </span>
    ) : null;
  // Label, value, then a footer at the bottom: in a row of KPIs every value sits on the same line.
  return (
    <div className="flex flex-1 flex-col gap-1">
      {block.title === undefined ? <span className="text-[13px] text-ink-muted">{measure.label}</span> : null}
      <span className="text-2xl leading-tight font-semibold tracking-tight tabular-nums" title={formatValue(now, measure)}>
        {compactValue(now ?? '0', measure)}
      </span>
      {note !== null || points.length > 1 ? (
        <div className="mt-auto flex min-h-6 items-end justify-between gap-3 pt-1 text-[12.5px]">
          {note ?? <span />}
          <Spark points={points} />
        </div>
      ) : null}
    </div>
  );
}

function targetOf(block: ReportBlock, result: GroupsResult): number | undefined {
  const t = block.options?.target;
  if (t === undefined) return undefined;
  if (typeof t === 'number') return t;
  return num(result.total.values[t]);
}

export function Target({
  block,
  result,
  measure,
}: {
  block: ReportBlock;
  result: GroupsResult;
  measure: Measure | undefined;
}): ReactElement {
  if (!measure) return <p className="text-sm text-ink-muted">No measure.</p>;
  const now = result.total.values[measure.id] ?? null;
  const target = targetOf(block, result) ?? 0;
  const share = target > 0 ? Math.max(0, Math.min(1, num(now) / target)) : 0;
  const pct = Math.round(share * 100);
  if (block.kind === 'progress')
    return (
      <div className="flex flex-col gap-2">
        {block.title === undefined ? <span className="text-[13px] text-ink-muted">{measure.label}</span> : null}
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-2xl font-semibold tabular-nums">{pct}%</span>
          <span className="text-[12.5px] text-ink-muted">
            {compactValue(now ?? '0', measure)} of {compactValue(String(target), measure)}
          </span>
        </div>
        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={measure.label}
          className="h-1.5 rounded-full bg-hairline"
        >
          <div className="h-1.5 rounded-full bg-chart-2" style={{ width: `${String(pct)}%` }} />
        </div>
      </div>
    );
  // A half circle: 0 on the left, the target on the right.
  const angle = Math.PI * (1 - share);
  const x = 50 + 42 * Math.cos(angle);
  const y = 52 - 42 * Math.sin(angle);
  return (
    <div className="flex items-center gap-3.5">
      <svg
        role="img"
        aria-label={`${measure.label}: ${String(pct)}% of the target`}
        width="96"
        height="56"
        viewBox="0 0 100 58"
        className="shrink-0"
      >
        <path d="M8 52a42 42 0 0 1 84 0" fill="none" stroke="var(--ew-hairline)" strokeWidth="10" strokeLinecap="round" />
        {share > 0 ? (
          <path
            d={`M8 52A42 42 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}`}
            fill="none"
            stroke="var(--ew-chart1)"
            strokeWidth="10"
            strokeLinecap="round"
          />
        ) : null}
      </svg>
      <span className="flex flex-col gap-0.5">
        {block.title === undefined ? <span className="text-[13px] text-ink-muted">{measure.label}</span> : null}
        <span className="text-[22px] font-semibold tabular-nums">{pct}%</span>
        <span className="text-[12.5px] text-ink-muted">
          {compactValue(now ?? '0', measure)} of {compactValue(String(target), measure)}
        </span>
      </span>
    </div>
  );
}
