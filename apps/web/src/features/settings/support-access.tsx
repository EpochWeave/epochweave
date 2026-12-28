import { Button, EmptyState, SimpleDialog, StatusBadge, formatDateTime, useToast, Loading, RowsSkeleton } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ApiError } from '../../shared/api/client';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWrite } from '../../shared/workspace/workspace';
import { SettingsGroup, SettingsPage } from '../../shared/ui/settings-rows';

interface SupportRequest {
  readonly id: string;
  readonly staffName: string;
  readonly reason: string;
  readonly hours: number;
  readonly status: 'requested' | 'approved' | 'declined' | 'ended' | 'expired';
  readonly requestedAt: string;
  readonly decidedAt?: string;
  readonly expiresAt?: string;
}

interface Activity {
  readonly at: string;
  readonly staffName: string;
  readonly action: string;
  readonly reason: string;
}

const STATUS: Record<SupportRequest['status'], { label: string; tone: 'neutral' | 'settled' | 'attention' | 'refused' }> = {
  requested: { label: 'Waiting for you', tone: 'attention' },
  approved: { label: 'Has access', tone: 'settled' },
  declined: { label: 'Declined', tone: 'neutral' },
  ended: { label: 'Ended', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
};

/** Staff actions, in words the owner reads. */
const ACTION: Record<string, string> = {
  'support.request': 'Asked to look at the setup',
  'support.read': 'Looked at the setup',
  'client.suspend': 'Suspended the workspace',
  'client.restore': 'Restored the workspace',
};

const hours = (n: number): string => (n === 1 ? '1 hour' : `${String(n)} hours`);

/**
 * Support access (ADR 0031): EpochWeave staff see inside this workspace only when its owners say
 * yes, for the hours asked, read-only. Everything staff did here is listed.
 */
export function SupportAccess(): ReactElement {
  const requests = useRead<{ requests: SupportRequest[] }>('support.requests');
  const activity = useRead<{ activity: Activity[] }>('support.activity');
  if (requests.error instanceof ApiError && requests.error.code === 'FORBIDDEN')
    return (
      <EmptyState title="Only the workspace's owners decide this">
        Ask an owner of this workspace to answer requests from EpochWeave support.
      </EmptyState>
    );
  const rows = requests.data?.requests ?? [];
  const open = rows.filter((r) => r.status === 'requested' || r.status === 'approved');
  const past = rows.filter((r) => !(r.status === 'requested' || r.status === 'approved'));
  return (
    <SettingsPage>
      <p className="max-w-[70ch] text-[13.5px] text-ink-muted">
        EpochWeave support never sees inside your workspace unless you say yes. Access is read-only, shows your setup (objects, fields,
        workflows and their runs) but not your records, and ends on its own.
      </p>
      {requests.error ? <ErrorNote error={requests.error} /> : null}
      {requests.isLoading ? (
        <SettingsGroup title="Requests">
          <Loading label="Loading requests">
            <RowsSkeleton rows={1} end={2} className="px-[18px] py-3.5" />
          </Loading>
        </SettingsGroup>
      ) : (
        <SettingsGroup title="Requests">
          {open.length === 0 ? (
            <p className="px-[18px] py-3.5 text-sm text-ink-muted">No open requests. Support asks here when they need to look.</p>
          ) : (
            open.map((r) => <RequestRow key={r.id} r={r} />)
          )}
        </SettingsGroup>
      )}
      {past.length > 0 ? (
        <SettingsGroup title="Earlier requests">
          {past.map((r) => (
            <RequestRow key={r.id} r={r} />
          ))}
        </SettingsGroup>
      ) : null}
      <SettingsGroup title="What EpochWeave staff did here" description="Every request, every look under access, and any suspension.">
        {activity.isLoading ? (
          <Loading label="Loading what staff did" className="divide-y divide-hairline text-sm">
            <RowsSkeleton rows={3} lines={1} className="px-[18px] py-2.5" />
          </Loading>
        ) : (activity.data?.activity ?? []).length === 0 ? (
          <p className="px-[18px] py-3.5 text-sm text-ink-muted">Nothing yet.</p>
        ) : (
          (activity.data?.activity ?? []).map((a, i) => (
            <div key={`${a.at}-${String(i)}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-[18px] py-2.5 text-sm">
              <span className="w-40 shrink-0 text-ink-muted tabular-nums">{formatDateTime(a.at)}</span>
              <span className="text-ink">
                {a.staffName}: {ACTION[a.action] ?? a.action}
              </span>
              <span className="basis-full text-[13px] text-ink-muted sm:basis-auto">{a.reason}</span>
            </div>
          ))
        )}
      </SettingsGroup>
    </SettingsPage>
  );
}

function RequestRow({ r }: { r: SupportRequest }): ReactElement {
  const decide = useWrite<{ request: string; approve: boolean }>('support.decide');
  const end = useWrite<{ request: string }>('support.end');
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const error = decide.error ?? end.error;
  return (
    <div className="flex flex-col gap-2 px-[18px] py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink">
            {r.staffName} asks for {hours(r.hours)}
          </p>
          <p className="text-[13.5px] text-ink">{r.reason}</p>
          <p className="text-[13px] text-ink-muted">
            Asked {formatDateTime(r.requestedAt)}
            {r.status === 'approved' && r.expiresAt !== undefined ? `, access ends ${formatDateTime(r.expiresAt)}` : ''}
          </p>
        </div>
        <StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge>
        {r.status === 'requested' ? (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={decide.isPending}
              onClick={() => {
                decide.mutate(
                  { request: r.id, approve: false },
                  {
                    onSuccess: () => {
                      toast({ message: 'Declined', tone: 'settled' });
                    },
                  },
                );
              }}
            >
              Decline
            </Button>
            <Button
              size="sm"
              disabled={decide.isPending}
              onClick={() => {
                setConfirm(true);
              }}
            >
              Give access
            </Button>
          </>
        ) : null}
        {r.status === 'approved' ? (
          <Button
            variant="outline"
            size="sm"
            disabled={end.isPending}
            onClick={() => {
              end.mutate(
                { request: r.id },
                {
                  onSuccess: () => {
                    toast({ message: 'Access ended', tone: 'settled' });
                  },
                },
              );
            }}
          >
            End access
          </Button>
        ) : null}
      </div>
      {error ? <ErrorNote error={error} /> : null}
      <SimpleDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Give ${r.staffName} access for ${hours(r.hours)}?`}
        description="They can read your setup and workflow runs, not your records, and change nothing. You can end it at any time."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setConfirm(false);
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                decide.mutate(
                  { request: r.id, approve: true },
                  {
                    onSuccess: () => {
                      setConfirm(false);
                      toast({ message: 'Access given', tone: 'settled' });
                    },
                  },
                );
              }}
            >
              Give access
            </Button>
          </>
        }
      />
    </div>
  );
}
