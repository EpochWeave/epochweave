import { Button, OptionSelect, SimpleDialog, StatusBadge, Loading, RowsSkeleton } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ErrorNote } from '../../../shared/ui/page';
import { useRead, useWrite } from '../../../shared/workspace/workspace';
import type { RecordJson } from '../../../shared/format/values';

type ShareTarget = { type: 'user'; id: string } | { type: 'role'; key: string };

export function ShareDialog({ record, onClose }: { record: RecordJson; onClose: () => void }): ReactElement {
  const shares = useRead<{ target: ShareTarget; level: 'viewer' | 'editor' }[]>('records.shares', { object: record.object, id: record.id });
  const members = useRead<{ user: { id: string; displayName: string; email: string } }[]>('members.list');
  const roles = useRead<{ key: string; label: string }[]>('roles.list');
  const share = useWrite<{ object: string; id: string; with: ShareTarget; level: 'viewer' | 'editor' }>('records.share');
  const unshare = useWrite<{ object: string; id: string; with: ShareTarget }>('records.unshare');
  const [target, setTarget] = useState<string>();
  const [level, setLevel] = useState<'viewer' | 'editor'>('viewer');
  const nameOf = (t: ShareTarget): string =>
    t.type === 'user'
      ? (members.data?.find((m) => m.user.id === t.id)?.user.displayName ?? 'A person')
      : `Everyone with the ${roles.data?.find((r) => r.key === t.key)?.label ?? t.key} role`;
  const options = [
    ...(members.data ?? []).map((m) => ({ value: `user:${m.user.id}`, label: `${m.user.displayName} (${m.user.email})` })),
    ...(roles.data ?? []).map((r) => ({ value: `role:${r.key}`, label: `Role: ${r.label}` })),
  ];
  const parse = (v: string): ShareTarget => (v.startsWith('user:') ? { type: 'user', id: v.slice(5) } : { type: 'role', key: v.slice(5) });
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Share"
      description="People and roles you share with can see this record even when their role would not let them."
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <OptionSelect
              aria-label="Person or role"
              value={target}
              onValueChange={setTarget}
              options={options}
              placeholder="Choose a person or role"
              loading={members.isLoading || roles.isLoading}
            />
          </div>
          <div className="w-32">
            <OptionSelect
              aria-label="Access"
              value={level}
              onValueChange={(v) => {
                setLevel(v === 'editor' ? 'editor' : 'viewer');
              }}
              options={[
                { value: 'viewer', label: 'Can view' },
                { value: 'editor', label: 'Can edit' },
              ]}
            />
          </div>
          <Button
            disabled={target === undefined || share.isPending}
            onClick={() => {
              if (target !== undefined)
                share.mutate(
                  { object: record.object, id: record.id, with: parse(target), level },
                  {
                    onSuccess: () => {
                      setTarget(undefined);
                    },
                  },
                );
            }}
          >
            Share
          </Button>
        </div>
        {share.error ? <ErrorNote error={share.error} /> : null}
        {shares.isLoading ? (
          <Loading label="Loading who it is shared with">
            <RowsSkeleton rows={2} lines={1} end={2} className="border-b border-rule py-2 last:border-b-0" />
          </Loading>
        ) : null}
        <ul>
          {(shares.data ?? []).map((s) => (
            <li
              key={JSON.stringify(s.target)}
              className="flex items-center justify-between gap-2 border-b border-rule py-2 last:border-b-0"
            >
              <span>{nameOf(s.target)}</span>
              <span className="flex items-center gap-2">
                <StatusBadge tone="thread">{s.level === 'editor' ? 'Can edit' : 'Can view'}</StatusBadge>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    unshare.mutate({ object: record.object, id: record.id, with: s.target });
                  }}
                >
                  Remove
                </Button>
              </span>
            </li>
          ))}
          {shares.data?.length === 0 ? <li className="text-ink-muted">Not shared with anyone directly.</li> : null}
        </ul>
      </div>
    </SimpleDialog>
  );
}
