import { BoxSkeleton, TextSkeleton, cn, skeletonWidth, times } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { NUMERIC, type FieldInfo } from '../../../shared/metadata/metadata';
import { useWorkspace } from '../../../shared/workspace/workspace';
import { RowsLoading } from '../fields/value-loading';

/** A table block on its way: its own column names, and a few rows. */
export function TableLoading({ columns }: { columns: readonly FieldInfo[] }): ReactElement {
  const { meta } = useWorkspace();
  return (
    <div className="overflow-hidden rounded-[10px] border border-hairline">
      <table className="cards-on-phone w-full text-sm">
        <thead>
          <tr className="border-b border-hairline bg-head-band text-left text-xs text-ink-muted">
            {columns.map((c) => (
              <th key={c.id} scope="col" className={cn('px-3 py-2 font-medium', NUMERIC.has(c.props.type) && 'text-right')}>
                {c.props.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <RowsLoading meta={meta} columns={columns} cell="px-3 py-2" />
        </tbody>
      </table>
    </div>
  );
}

/** Messages on their way: who wrote each and when, over what they said. */
export function MessagesLoading(): ReactElement {
  return (
    <div className="flex flex-col gap-4">
      {times(2).map((n) => (
        <div key={n} className="flex gap-3">
          <BoxSkeleton className="size-6 rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="text-xs">
              <TextSkeleton className="w-32" />
            </div>
            <BoxSkeleton className={cn('mt-1 w-full rounded-xl rounded-tl-sm bg-sunken', n === 0 ? 'h-16' : 'h-10')} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** What happened to a record, on its way: a mark, who did what, and when. */
export function TimelineLoading({ entries = 4 }: { entries?: number }): ReactElement {
  return (
    <div className="flex flex-col">
      {times(entries).map((n) => (
        <div key={n} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 pb-4 text-sm last:pb-0">
          <BoxSkeleton className="mt-0.5 size-7 rounded-full" />
          <div className="min-w-0">
            <TextSkeleton className={n % 2 === 0 ? 'w-44' : 'w-36'} />
            <div className="text-xs">
              <TextSkeleton className="w-20 opacity-60" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Workflow runs on their way: a dot, the workflow, how it went and when. */
export function RunsLoading(): ReactElement {
  return (
    <div className="flex flex-col gap-2 text-sm">
      {times(3).map((n) => (
        <div key={n} className="flex items-center gap-2.5">
          <BoxSkeleton className="size-2 rounded-full" />
          <div className="min-w-0 flex-1">
            <TextSkeleton className={skeletonWidth(n)} />
          </div>
          <TextSkeleton className="w-16 opacity-60" />
          <TextSkeleton className="w-12 opacity-60" />
        </div>
      ))}
    </div>
  );
}
