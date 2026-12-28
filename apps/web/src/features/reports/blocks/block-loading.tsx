import type { ReportBlock } from '@ew/shared/contracts';
import { BoxSkeleton, Loading, TextSkeleton, cn, times } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { CardShape, ChartShape, FigureShape, RingShape, TableShape } from '../../../shared/ui/block-shapes';
import { blockSpan, defaultWidth } from '../domain/result';

/** A report's or dashboard's blocks on their way: each in its place and width, in the shape of its kind. */
export function BlocksLoading({ blocks }: { blocks: readonly ReportBlock[] }): ReactElement {
  return (
    <Loading label="Working out the figures" className="grid grid-cols-12 gap-4">
      {blocks.map((b) => (
        <div key={b.id} className={cn('min-w-0', blockSpan(b.width ?? defaultWidth(b.kind), b.kind))}>
          {b.kind === 'text' ? (
            <CardShape title={b.title}>
              <p className="whitespace-pre-line text-sm text-ink">{b.options?.text ?? ''}</p>
            </CardShape>
          ) : (
            <CardShape title={b.title} quiet={b.kind === 'kpi' || b.kind === 'gauge' || b.kind === 'progress'}>
              <Shape kind={b.kind} />
            </CardShape>
          )}
        </div>
      ))}
    </Loading>
  );
}

function Shape({ kind }: { kind: ReportBlock['kind'] }): ReactElement {
  switch (kind) {
    case 'kpi':
      return <FigureShape />;
    case 'gauge':
      return (
        <div className="flex items-center gap-3.5">
          <BoxSkeleton className="h-[50px] w-[90px] rounded-b-none rounded-t-full" />
          <TextSkeleton className="w-14" />
        </div>
      );
    case 'progress':
      return (
        <div className="flex flex-col gap-2">
          <div className="text-2xl">
            <TextSkeleton className="w-16" />
          </div>
          <BoxSkeleton className="h-1.5 w-full rounded-full" />
        </div>
      );
    case 'donut':
      return <RingShape />;
    case 'funnel':
      return (
        <div className="flex flex-col gap-1.5">
          {['w-full', 'w-4/5', 'w-3/5', 'w-2/5'].map((w) => (
            <BoxSkeleton key={w} className={cn('h-[34px] rounded-[7px]', w)} />
          ))}
        </div>
      );
    case 'treemap':
      return (
        <div className="grid h-[220px] grid-cols-3 grid-rows-2 gap-0.5">
          <BoxSkeleton className="col-span-2 row-span-2 h-auto" />
          <BoxSkeleton className="h-auto" />
          <BoxSkeleton className="h-auto opacity-60" />
        </div>
      );
    case 'heatmap':
    case 'calendar':
      return (
        <div className="grid grid-cols-12 gap-1">
          {times(60).map((n) => (
            <BoxSkeleton key={n} className={cn('h-[22px] rounded-[4px]', n % 3 === 0 && 'opacity-50')} />
          ))}
        </div>
      );
    case 'statement':
      return <TableShape rows={10} columns={3} />;
    case 'table':
    case 'pivot':
      return <TableShape />;
    default:
      return <ChartShape />;
  }
}
