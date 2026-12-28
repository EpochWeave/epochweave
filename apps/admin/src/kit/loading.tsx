import { BoxSkeleton, Loading, TextSkeleton, cn, skeletonWidth, times } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { Block, Panel, RecordBody } from './record';

/** A record page on its way: the way back, its name and actions, its details at the side, and a panel of rows. */
export function RecordLoading({ crumb }: { crumb: string }): ReactElement {
  return (
    <Loading className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-1.5 border-b border-hairline px-6 pb-3 pt-2.5">
        <div className="flex min-h-[26px] items-center gap-1.5 text-[13px] text-ink-muted">
          {crumb}
          <span>/</span>
          <TextSkeleton className="w-24" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-3 text-2xl">
            <TextSkeleton className="w-56" />
            <BoxSkeleton className="h-6 w-16 rounded-full" />
          </div>
          <BoxSkeleton className="h-8 w-52 rounded-lg opacity-60" />
        </div>
      </div>
      <RecordBody
        aside={times(2).map((s) => (
          <div key={s} className="flex flex-col gap-0.5 border-t border-hairline pt-3 first:border-t-0 first:pt-0">
            <div className="px-2.5 pb-1">
              <TextSkeleton className="w-20" />
            </div>
            {times(4).map((n) => (
              <div key={n} className="grid grid-cols-[116px_minmax(0,1fr)] items-center px-2.5 py-1.5">
                <TextSkeleton className="w-16 opacity-60" />
                <TextSkeleton className={skeletonWidth(s + n)} />
              </div>
            ))}
          </div>
        ))}
      >
        <div className="flex gap-6 border-b border-hairline px-3 py-[9px] text-sm">
          <TextSkeleton className="w-24" />
          <TextSkeleton className="w-20 opacity-60" />
        </div>
        <Panel>
          <PanelRowsLoading rows={5} />
        </Panel>
      </RecordBody>
    </Loading>
  );
}

/** Rows of a panel on their way: a name, a quieter line under it, and a value at the end. */
export function PanelRowsLoading({ rows, lines = 1 }: { rows: number; lines?: 1 | 2 | 3 }): ReactElement {
  return (
    <>
      {times(rows).map((n) => (
        <div key={n} className={cn('flex items-center justify-between gap-3 px-3', lines === 1 ? 'py-2' : 'py-3')}>
          <div className="min-w-0 flex-1">
            <TextSkeleton className={skeletonWidth(n)} />
            {times(lines - 1).map((l) => (
              <div key={l} className="text-[13px]">
                <TextSkeleton className={l === 0 ? 'w-80 opacity-60' : 'w-40 opacity-60'} />
              </div>
            ))}
          </div>
          <TextSkeleton className="w-16" />
        </div>
      ))}
    </>
  );
}

/** Blocks of figures on their way, under their own headings. */
export function FiguresLoading({
  blocks,
}: {
  blocks: readonly { readonly title: string; readonly figures: readonly string[] }[];
}): ReactElement {
  return (
    <Loading label="Checking" className="flex flex-col gap-6">
      {blocks.map((b) => (
        <Block key={b.title} title={b.title}>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {b.figures.map((f) => (
              <div key={f} className="rounded-[10px] bg-sunken px-3 py-2.5">
                <p className="truncate text-xs text-ink-muted">{f}</p>
                <div className="mt-0.5 text-[18px]">
                  <TextSkeleton className="w-14" />
                </div>
                <div className="text-xs">
                  <TextSkeleton className="w-24 opacity-60" />
                </div>
              </div>
            ))}
          </div>
        </Block>
      ))}
    </Loading>
  );
}

/** The console before it is known who is asking: its rail, and a list. */
export function ConsoleLoading(): ReactElement {
  return (
    <Loading label="Opening the console" className="flex h-dvh bg-ground">
      <div className="hidden w-16 shrink-0 flex-col items-center gap-1 bg-night py-3.5 md:flex">
        {times(8).map((n) => (
          <span key={n} className="grid size-10 place-items-center">
            <BoxSkeleton className="size-5 rounded bg-white/15" />
          </span>
        ))}
        <span className="flex-1" />
        <BoxSkeleton className="size-8 rounded-full bg-white/15" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden md:p-3">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper md:rounded-sheet md:shadow-sheet">
          <div className="px-6 pb-2.5 pt-3.5 text-xl">
            <TextSkeleton className="w-44" />
          </div>
          <div className="px-6 py-2.5">
            <BoxSkeleton className="h-[34px] w-[300px] max-w-full rounded-[9px] opacity-60" />
          </div>
          {times(10).map((r) => (
            <div
              key={r}
              className={cn(
                'flex shrink-0 items-center gap-6 border-b border-neutral-soft px-6 text-sm',
                r === 0 ? 'h-10 border-t border-hairline bg-head-band text-[13px]' : 'h-[52px]',
              )}
            >
              {times(5).map((c) => (
                <div key={c} className={cn('min-w-0 flex-1', c > 1 && 'max-sm:hidden')}>
                  <TextSkeleton className={r === 0 ? 'w-16 opacity-60' : skeletonWidth(r + c)} />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}
