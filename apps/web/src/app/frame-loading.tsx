import { BoxSkeleton, Loading, Mark, TextSkeleton, cn, times } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { useLocation } from 'react-router';
import { useSidebarOpen } from '../features/sidebar/sidebar-state';
import { PageLoading } from './page-loading';

const NAMES = ['w-24', 'w-16', 'w-28', 'w-20', 'w-32', 'w-20'] as const;

/** Rows of the sidebar on their way: icons with names, or icons alone when it is folded. */
function Rows({ rows, narrow }: { rows: number; narrow: boolean }): ReactElement {
  return (
    <>
      {times(rows).map((n) => (
        <div key={n} className={cn('flex shrink-0 items-center text-[13.5px]', narrow ? 'size-10 justify-center' : 'h-8 gap-2.5 px-2.5')}>
          <BoxSkeleton className="size-[1.05rem] rounded bg-white/15" />
          {narrow ? null : <TextSkeleton className={cn('bg-white/10', NAMES[n % NAMES.length])} />}
        </div>
      ))}
    </>
  );
}

/** The app before the workspace is known: its sidebar as this person left it, and the page they are opening. */
export function FrameLoading(): ReactElement {
  const { pathname } = useLocation();
  const narrow = !useSidebarOpen().open;
  const path = pathname.replace(/^\/w\/[^/]+/, '');
  const side = narrow ? 'items-center px-3' : 'px-2.5';
  // Screens and setting up fill the window with their own bar, as in the frame itself.
  if (path.startsWith('/s/') || path.startsWith('/setup'))
    return (
      <div className="flex h-dvh flex-col bg-ground text-ink">
        <PageLoading path={path} />
      </div>
    );
  return (
    <div className="flex h-dvh bg-ground text-ink">
      <Loading label="Opening the workspace" className={cn('hidden shrink-0 flex-col bg-night md:flex', narrow ? 'w-16' : 'w-60')}>
        <div className={cn('flex shrink-0 items-center gap-2.5 pb-3 pt-3.5', narrow ? 'flex-col px-3' : 'px-3.5')}>
          <span className={cn('grid shrink-0 place-items-center text-night-ink', narrow ? 'size-10' : 'h-9 w-7')}>
            <Mark className="w-7" label="" />
          </span>
          {narrow ? null : <TextSkeleton className="w-28 bg-white/15" />}
        </div>
        <div className={cn('flex shrink-0 flex-col gap-0.5 pb-2', side)}>
          {narrow ? (
            <Rows rows={2} narrow />
          ) : (
            <div className="flex gap-1.5 pb-2">
              <BoxSkeleton className="h-9 flex-1 rounded-lg bg-white/[0.06]" />
              <BoxSkeleton className="size-9 rounded-lg bg-white/[0.06]" />
            </div>
          )}
          <Rows rows={1} narrow={narrow} />
        </div>
        <div className={cn('flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden py-2', side)}>
          <Rows rows={8} narrow={narrow} />
        </div>
        {narrow ? (
          <div className={cn('flex shrink-0 flex-col gap-0.5 border-t border-white/[0.07] py-2', side)}>
            <Rows rows={3} narrow />
          </div>
        ) : (
          <div className="flex shrink-0 gap-1 border-t border-white/[0.07] p-2">
            {times(3).map((n) => (
              <div key={n} className="flex h-12 flex-1 flex-col items-center justify-center gap-1.5">
                <BoxSkeleton className="size-[1.05rem] rounded bg-white/15" />
                <BoxSkeleton className="h-2 w-12 rounded bg-white/10" />
              </div>
            ))}
          </div>
        )}
        <div className={cn('flex h-14 shrink-0 items-center gap-2.5 border-t border-white/[0.07]', narrow ? 'justify-center' : 'px-4')}>
          <BoxSkeleton className="size-7 rounded-full bg-white/15" />
          {narrow ? null : <TextSkeleton className="w-24 bg-white/10" />}
        </div>
      </Loading>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden md:p-3">
        <div aria-hidden className="flex h-12 shrink-0 items-center gap-3 border-b border-rule bg-paper px-5 md:hidden">
          <BoxSkeleton className="size-4" />
          <Mark className="w-7" label="" />
          <TextSkeleton className="w-28" />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper md:rounded-sheet md:shadow-sheet">
          <PageLoading path={path} />
        </div>
      </div>
    </div>
  );
}
