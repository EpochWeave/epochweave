import {
  Button,
  EmptyState,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useToast,
  Loading,
  RowsSkeleton,
} from '@ew/ui/components';
import { useInfiniteQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import type { ReactElement } from 'react';
import { describeError } from '../../shared/api/client';
import { useSession } from '../../shared/workspace/session';
import { ErrorNote } from '../../shared/ui/page';
import { useWorkspace, useWrite } from '../../shared/workspace/workspace';
import type { RecordJson } from '../../shared/format/values';
import { formatMoment } from '../../shared/format/dates';
import { recordTitle } from '../../shared/metadata/record-title';

interface DeletedRecord {
  readonly record: RecordJson;
  readonly deletedAt: string;
  readonly deletedBy?: string;
}

interface Page {
  readonly records: DeletedRecord[];
  readonly next?: string;
}

/**
 * The records of one object that were deleted, newest first, each with Restore. The server shows only
 * those the person may read, and restores only those they could have deleted.
 */
export function RecentlyDeleted({
  object,
  open,
  onOpenChange,
}: {
  object: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}): ReactElement {
  const { id: ws, meta, settings } = useWorkspace();
  const { api } = useSession();
  const toast = useToast();
  const o = meta.object(object);
  const plural = o?.props.labelPlural.toLowerCase() ?? 'records';
  const list = useInfiniteQuery({
    queryKey: [ws, 'records.deleted', object],
    enabled: open,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.command<Page>(ws, 'records.deleted', { object, limit: 50, ...(pageParam !== undefined ? { after: pageParam } : {}) }),
    getNextPageParam: (p) => p.next,
  });
  const restore = useWrite<{ object: string; id: string; version: number }>('records.restore');
  const rows = list.data?.pages.flatMap((p) => p.records) ?? [];
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[440px]">
        <SheetHeader className="border-b border-line px-5 py-4">
          <SheetTitle>Recently deleted</SheetTitle>
          <SheetDescription>Deleted {plural} you can see. Restoring one puts it back where it was, with its history.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {list.error ? (
            <ErrorNote error={list.error} />
          ) : list.isLoading ? (
            <Loading className="divide-y divide-line">
              <RowsSkeleton rows={5} end={1} className="py-3" />
            </Loading>
          ) : rows.length === 0 ? (
            <EmptyState title={`No deleted ${plural}`}>When someone deletes one, it waits here until it is restored.</EmptyState>
          ) : (
            <ul className="flex flex-col divide-y divide-line" aria-label={`Deleted ${plural}`}>
              {rows.map((d) => {
                const title = recordTitle(meta, d.record);
                return (
                  <li key={d.record.id} className="flex items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-ink">{title}</p>
                      <p className="text-sm text-ink-muted">Deleted {formatMoment(d.deletedAt, settings.timeZone)}</p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={restore.isPending}
                      aria-label={`Restore ${title}`}
                      onClick={() => {
                        restore.mutate(
                          { object, id: d.record.id, version: d.record.version },
                          {
                            onSuccess: () => {
                              toast({ tone: 'settled', message: `${title} restored` });
                            },
                            onError: (e) => {
                              toast({ tone: 'refused', message: describeError(e) });
                            },
                          },
                        );
                      }}
                    >
                      <RotateCcw aria-hidden />
                      Restore
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {list.hasNextPage ? (
            <Button variant="ghost" className="mt-2 w-full" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              Show more
            </Button>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
