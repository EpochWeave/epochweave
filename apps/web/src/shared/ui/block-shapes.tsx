import { BoxSkeleton, TextSkeleton, cn, skeletonWidth, times } from '@ew/ui/components';
import type { ReactElement, ReactNode } from 'react';

/** The card a report block sits in, with its real title when that is known. */
export function CardShape({
  title,
  quiet = false,
  className,
  children,
}: {
  title?: string | undefined;
  /** A figure's small title rather than a chart's. */
  quiet?: boolean;
  className?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <div
      className={cn(
        'flex h-full min-w-0 flex-col gap-2.5 rounded-xl border border-hairline bg-surface px-4 py-3.5',
        quiet && 'gap-1.5',
        className,
      )}
    >
      <div className={cn(quiet ? 'text-[13px] text-ink-muted' : 'text-[15px] font-semibold text-ink')}>
        {title ?? <TextSkeleton className={quiet ? 'w-24' : 'w-36'} />}
      </div>
      {children}
    </div>
  );
}

/** One figure and the line under it. */
export function FigureShape(): ReactElement {
  return (
    <div className="flex flex-1 flex-col gap-1">
      <div className="text-2xl leading-tight max-sm:text-xl">
        <TextSkeleton className="w-28" />
      </div>
      <div className="mt-auto flex min-h-6 items-end pt-1 text-[12.5px]">
        <TextSkeleton className="w-20 opacity-60" />
      </div>
    </div>
  );
}

const BARS = ['h-2/5', 'h-3/5', 'h-1/2', 'h-4/5', 'h-3/5', 'h-full', 'h-2/3', 'h-3/4', 'h-1/2', 'h-4/5'] as const;

/** A chart: its bars over the axis, as high as the chart will be. */
export function ChartShape({ className = 'h-[240px]' }: { className?: string }): ReactElement {
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex min-h-0 flex-1 items-end gap-[3%] border-b border-hairline pl-10 pr-2">
        {BARS.map((h, i) => (
          <BoxSkeleton key={i} className={cn('w-auto flex-1 shrink rounded-b-none rounded-t-[4px]', h)} />
        ))}
      </div>
      <div className="flex justify-between pl-10 pr-2 text-xs">
        {times(5).map((n) => (
          <TextSkeleton key={n} className="w-8 opacity-60" />
        ))}
      </div>
    </div>
  );
}

/** A ring with its legend beside it. */
export function RingShape(): ReactElement {
  return (
    <div className="flex items-center gap-4">
      <div className="size-[150px] shrink-0 animate-pulse rounded-full border-[26px] border-rule motion-reduce:animate-none" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-[12.5px]">
        {times(4).map((n) => (
          <TextSkeleton key={n} className={skeletonWidth(n)} />
        ))}
      </div>
    </div>
  );
}

/** A table: a banded head over ruled rows, the figures at the end. */
export function TableShape({ rows = 6, columns = 4 }: { rows?: number; columns?: number }): ReactElement {
  return (
    <div className="overflow-hidden rounded-lg border border-hairline text-sm">
      {times(rows + 1).map((r) => (
        <div key={r} className={cn('flex h-[37px] items-center gap-6 px-4', r === 0 ? 'bg-head-band text-xs' : 'border-t border-hairline')}>
          {times(columns).map((c) => (
            <div key={c} className={cn('min-w-0 flex-1', c > 1 && 'max-sm:hidden')}>
              <TextSkeleton className={cn(c === 0 ? skeletonWidth(r) : 'ml-auto w-16', r === 0 && 'w-14 opacity-60')} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
