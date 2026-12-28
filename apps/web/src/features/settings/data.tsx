import { Button, FormField, Input, SimpleDialog, formatDate, formatDateTime, useToast, Loading } from '@ew/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import { ErrorNote } from '../../shared/ui/page';
import { SettingsLoading } from '../../shared/ui/page-loading';
import { saveFile } from '../../shared/ui/save-file';
import { useSession } from '../../shared/workspace/session';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { SettingRow, SettingsGroup, SettingsPage } from '../../shared/ui/settings-rows';

interface Deletion {
  readonly requestedAt: string;
  readonly dueAt: string;
  readonly requestedBy: string | null;
}

/**
 * Settings > Data and deletion (ADR 0034): owners export everything in the workspace, or delete it
 * after a 30-day wait that any owner can cancel.
 */
export function DataSettings(): ReactElement {
  const { id, settings } = useWorkspace();
  const { api } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.me() });
  const owner = me.data?.workspaces.find((w) => w.tenantId === id)?.role === 'owner';
  const deletion = useRead<{ deletion: Deletion | null }>('workspace.deletion');
  const toast = useToast();
  const [exporting, setExporting] = useState<'data' | 'files'>();
  const [exportError, setExportError] = useState<unknown>();

  const download = async (what: 'data' | 'files') => {
    setExporting(what);
    setExportError(undefined);
    try {
      const blob = await api.exportWorkspace(id, what);
      saveFile(
        blob,
        `${settings.name.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || 'workspace'} ${what === 'files' ? 'files' : 'export'} ${new Date().toISOString().slice(0, 10)}.${what === 'files' ? 'zip' : 'json'}`,
      );
      toast({ message: 'Export downloaded', tone: 'settled' });
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(undefined);
    }
  };

  if (me.isLoading || deletion.isLoading)
    return (
      <Loading>
        <SettingsLoading groups={2} rows={2} />
      </Loading>
    );
  const due = deletion.data?.deletion ?? null;
  return (
    <SettingsPage>
      {!owner ? (
        <p className="max-w-[70ch] text-[13.5px] text-ink-muted">Only the workspace’s owners can export all of its data or delete it.</p>
      ) : null}
      <SettingsGroup
        title="Export"
        description="Settings, members, your setup and every record, in one JSON file you can keep or move elsewhere. Files and photos come apart."
      >
        <SettingRow label="All data" description="Large workspaces take a minute.">
          {() => (
            <Button variant="outline" disabled={!owner || exporting !== undefined} onClick={() => void download('data')}>
              {exporting === 'data' ? 'Exporting…' : 'Export data'}
            </Button>
          )}
        </SettingRow>
        <SettingRow label="Files and photos" description="One ZIP, with a folder for each record.">
          {() => (
            <Button variant="outline" disabled={!owner || exporting !== undefined} onClick={() => void download('files')}>
              {exporting === 'files' ? 'Exporting…' : 'Export files'}
            </Button>
          )}
        </SettingRow>
      </SettingsGroup>
      {exportError ? <ErrorNote error={exportError} /> : null}
      <SettingsGroup title="Delete workspace">
        {due ? <Closing due={due} owner={owner} /> : <Delete owner={owner} name={settings.name} />}
      </SettingsGroup>
    </SettingsPage>
  );
}

function Closing({ due, owner }: { due: Deletion; owner: boolean }): ReactElement {
  const keep = useWrite<Record<string, never>>('workspace.cancelDeletion');
  const toast = useToast();
  return (
    <div className="flex flex-col gap-3 px-[18px] py-3.5">
      <p className="text-sm text-ink">
        This workspace will be deleted on <span className="font-medium">{formatDate(due.dueAt.slice(0, 10))}</span>
        {due.requestedBy !== null ? `, as ${due.requestedBy} asked on ${formatDateTime(due.requestedAt)}` : ''}. Every owner was emailed.
      </p>
      <div>
        <Button
          disabled={!owner || keep.isPending}
          onClick={() => {
            keep.mutate(
              {},
              {
                onSuccess: () => {
                  toast({ message: 'The workspace will not be deleted', tone: 'settled' });
                },
              },
            );
          }}
        >
          Keep this workspace
        </Button>
      </div>
      {keep.error ? <ErrorNote error={keep.error} /> : null}
    </div>
  );
}

function Delete({ owner, name }: { owner: boolean; name: string }): ReactElement {
  const request = useWrite<{ confirmName: string }>('workspace.requestDeletion');
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  return (
    <div className="flex flex-col gap-3 px-[18px] py-3.5">
      <p className="max-w-[70ch] text-sm text-ink">
        Deleting removes every record, file and setting in this workspace after 30 days. Until then any owner can keep it. Your account and
        your other workspaces stay.
      </p>
      <div>
        <Button
          variant="destructive"
          disabled={!owner}
          onClick={() => {
            setTyped('');
            setOpen(true);
          }}
        >
          Delete workspace…
        </Button>
      </div>
      <SimpleDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${name}?`}
        description="It is deleted in 30 days with everything in it. Every owner is emailed and can keep it until then."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={typed.trim() !== name || request.isPending}
              onClick={() => {
                request.mutate(
                  { confirmName: typed },
                  {
                    onSuccess: () => {
                      setOpen(false);
                    },
                  },
                );
              }}
            >
              Delete in 30 days
            </Button>
          </>
        }
      >
        <FormField label={`Type ${name} to confirm`}>
          {(p) => (
            <Input
              {...p}
              value={typed}
              autoComplete="off"
              onChange={(e) => {
                setTyped(e.target.value);
              }}
            />
          )}
        </FormField>
        {request.error ? <ErrorNote error={request.error} /> : null}
      </SimpleDialog>
    </div>
  );
}
