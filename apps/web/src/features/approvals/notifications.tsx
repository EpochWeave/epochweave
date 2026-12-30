import { Button, Hint, Popover, PopoverContent, PopoverTrigger, cn, Loading, TextSkeleton, skeletonWidth, times } from '@ew/ui/components';
import type { QuietKind } from '@ew/shared/contracts';
import {
  Bell,
  CalendarClock,
  CircleCheck,
  MessageSquare,
  MoveRight,
  Share2,
  Stamp,
  TriangleAlert,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { ago } from '../../shared/format/dates';

type NoticeKind = 'approvalAssigned' | 'approvalDecided' | QuietKind;

/** What each kind is about, so that a list of many reads at a glance. */
const ICON: Readonly<Record<NoticeKind, LucideIcon>> = {
  approvalAssigned: Stamp,
  approvalDecided: CircleCheck,
  assigned: UserCheck,
  moved: MoveRight,
  shared: Share2,
  reminder: CalendarClock,
  message: MessageSquare,
  runFailed: TriangleAlert,
};

interface Notice {
  readonly id: string;
  readonly kind: NoticeKind;
  readonly title: string;
  readonly body: string;
  readonly link?: {
    task?: string;
    tab?: 'waiting' | 'forms';
    object?: string;
    record?: string;
    mine?: true;
    run?: string;
    workflow?: string;
  };
  readonly createdAt: string;
  readonly read: boolean;
}

/** Where a notification opens. A message that is about nothing in particular opens nothing. */
export function noticePath(n: Pick<Notice, 'link'>): string | undefined {
  const l = n.link;
  if (l?.object !== undefined && l.record !== undefined) return `/o/${l.object}/${l.record}`;
  if (l?.mine === true) return '/mine';
  if (l?.run !== undefined && l.workflow !== undefined) return `/workflows/${l.workflow}?run=${l.run}`;
  if (l?.task !== undefined) return `/approvals?tab=${l.tab ?? 'waiting'}&task=${l.task}`;
  return undefined;
}

/** The bell on the rail: whatever waits on you or changed on what is yours. */
export function NotificationBell(): ReactElement {
  const { id } = useWorkspace();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const notices = useRead<{ items: Notice[]; unread: number }>('notifications.list', {}, { every: 60_000 });
  const read = useWrite<{ ids?: string[] }>('notifications.read');
  const unread = notices.data?.unread ?? 0;
  const items = notices.data?.items ?? [];
  const pick = (n: Notice): void => {
    if (!n.read) read.mutate({ ids: [n.id] });
    const path = noticePath(n);
    if (path === undefined) return;
    setOpen(false);
    void navigate(`/w/${id}${path}`);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint content="Notifications" side="right">
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={unread > 0 ? `Notifications, ${String(unread)} unread` : 'Notifications'}
            className={cn(
              'touch relative grid size-10 place-items-center rounded-[11px] transition-colors hover:bg-night-raised hover:text-white',
              open ? 'bg-night-raised text-white' : 'text-night-muted',
            )}
          >
            <Bell aria-hidden className="size-[1.15rem]" strokeWidth={1.8} />
            {unread > 0 ? (
              <span aria-hidden className="absolute right-2 top-2 size-2 rounded-full bg-night-accent ring-2 ring-night" />
            ) : null}
          </button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent side="right" align="end" className="w-[22rem] max-w-[calc(100vw-1rem)] p-0">
        <div className="flex items-center gap-2 border-b border-rule px-4 py-3">
          <h2 className="flex-1 text-sm font-semibold text-ink">Notifications</h2>
          {unread > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={read.isPending}
              onClick={() => {
                read.mutate({});
              }}
            >
              Mark all read
            </Button>
          ) : null}
        </div>
        {notices.isLoading ? (
          <Loading label="Loading notifications" className="divide-y divide-rule">
            {times(3).map((n) => (
              <div key={n} className="px-4 py-3 pl-9 text-sm">
                <TextSkeleton className={skeletonWidth(n + 2)} />
                <div className="mt-0.5 text-[13px]">
                  <TextSkeleton className="w-52 opacity-60" />
                </div>
                <div className="mt-1 text-xs">
                  <TextSkeleton className="w-16 opacity-60" />
                </div>
              </div>
            ))}
          </Loading>
        ) : items.length === 0 ? (
          <p className="px-4 py-6 text-sm text-ink-muted">
            Nothing yet. Approvals, records given to you, changes to what is yours and reminders show here.
          </p>
        ) : (
          <ul className="max-h-[26rem] divide-y divide-rule overflow-y-auto">
            {items.map((n) => {
              const Icon = ICON[n.kind];
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    className="flex w-full gap-3 px-4 py-3 text-left hover:bg-sunken/60 focus-visible:bg-sunken/60 focus-visible:outline-none"
                    onClick={() => {
                      pick(n);
                    }}
                  >
                    <Icon
                      aria-hidden
                      className={cn('mt-0.5 size-4 shrink-0', n.kind === 'runFailed' ? 'text-destructive' : 'text-ink-muted')}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-sm text-ink', !n.read && 'font-semibold')}>{n.title}</span>
                      {n.body !== '' ? <span className="mt-0.5 block text-[13px] text-ink-muted">{n.body}</span> : null}
                      <span className="mt-1 block text-xs text-ink-faint">
                        {ago(n.createdAt)}
                        {n.read ? '' : <span className="sr-only">, unread</span>}
                      </span>
                    </span>
                    <span aria-hidden className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-primary')} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
