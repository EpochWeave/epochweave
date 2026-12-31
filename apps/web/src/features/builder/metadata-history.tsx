import { LedgerTable, StatusBadge, useToast } from '@ew/ui/components';
import { ConfirmButton } from '../../shared/ui/confirm-button';
import { type ReactElement, useState } from 'react';
import { usePeople } from '../../shared/workspace/people';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { DataLossDialog, lossOf } from '../../shared/metadata/apply';
import { formatMoment } from '../../shared/format/dates';
import { ErrorNote, Section } from '../../shared/ui/page';
import { ApiError } from '../../shared/api/client';

export interface Version {
  readonly version: number;
  readonly at: string;
  readonly actor: { type: string; id: string };
  readonly title: string;
  readonly source: string;
}

export function MetadataHistory(): ReactElement {
  const { meta, settings } = useWorkspace();
  const history = useRead<Version[]>('metadata.history');
  const rollback = useWrite<{ toVersion: number; expectedVersion: number; approveDestructive?: boolean }>('metadata.rollback');
  const toast = useToast();
  const { names } = usePeople();
  const [losing, setLosing] = useState<{ version: number; message: string }>();
  const restore = (version: number, approveDestructive = false): void => {
    setLosing(undefined);
    rollback.mutate(
      { toVersion: version, expectedVersion: meta.version, ...(approveDestructive ? { approveDestructive } : {}) },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: `Restored version ${String(version)}` });
        },
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'DESTRUCTIVE_CHANGE_NEEDS_APPROVAL') setLosing({ version, message: lossOf(e) });
        },
      },
    );
  };
  const error = history.error ?? (losing === undefined ? rollback.error : null);
  const when = (at: string): string => formatMoment(at, settings.timeZone);
  return (
    <Section title="Versions">
      {error ? <ErrorNote error={error} /> : null}
      <LedgerTable
        caption="Metadata versions"
        rows={[...(history.data ?? [])].reverse()}
        rowKey={(v) => String(v.version)}
        loading={history.isLoading}
        empty="No changes yet."
        columns={[
          { key: 'version', label: 'Version', align: 'end', width: '6rem', render: (v) => v.version },
          { key: 'title', label: 'Change', render: (v) => v.title },
          {
            key: 'by',
            label: 'By',
            render: (v) =>
              v.source === 'ai' ? 'AI' : v.actor.type === 'module' ? `Module ${v.actor.id}` : (names.get(v.actor.id) ?? 'Someone who left'),
          },
          { key: 'at', label: 'When', render: (v) => when(v.at) },
          {
            key: 'restore',
            label: '',
            width: '8rem',
            render: (v) =>
              v.version === meta.version ? (
                <StatusBadge tone="settled">Current</StatusBadge>
              ) : (
                <ConfirmButton
                  label="Restore"
                  tone="plain"
                  title={`Go back to version ${String(v.version)}?`}
                  description={`Everything built since then goes, for everyone: objects, fields, screens, reports and workflows. You can come back to version ${String(meta.version)} from here.`}
                  disabled={rollback.isPending}
                  onConfirm={() => {
                    restore(v.version);
                  }}
                />
              ),
          },
        ]}
      />
      <DataLossDialog
        message={losing?.message}
        onKeep={() => {
          setLosing(undefined);
          rollback.reset();
        }}
        onRemove={() => {
          if (losing) restore(losing.version, true);
        }}
      />
    </Section>
  );
}
