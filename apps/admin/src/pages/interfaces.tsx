import { Button } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import { useSearchParams } from 'react-router';
import type { InterfaceStep, InterfaceVersion, VersionStatus } from '../api';
import { ConfirmDialog, DataTable, ErrorNote, ListFooter, ListHeader, Person, ViewTabs, when } from '../kit';
import { useApi } from '../session';

const TABS = ['waiting', 'approved', 'rejected', 'pulled'] as const satisfies readonly VersionStatus[];
const LABEL: Record<VersionStatus, string> = { waiting: 'Waiting', approved: 'Approved', rejected: 'Rejected', pulled: 'Pulled' };
const STEPS: Record<VersionStatus, readonly InterfaceStep[]> = {
  waiting: ['approve', 'reject'],
  approved: ['pull'],
  rejected: [],
  pulled: [],
};
const VERB: Record<InterfaceStep, string> = { approve: 'Approve', reject: 'Reject', pull: 'Pull' };
const MEANS: Record<InterfaceStep, string> = {
  approve: 'The registry signs it and every workspace can use it. It runs in a page of its own and cannot reach records it was not given.',
  reject: 'It is not listed. The publisher sees your reason.',
  pull: 'No screen can start using it. Screens that have it keep working.',
};

/** Developers' interfaces: what each needs, what it sends, and the review. */
export function Interfaces(): ReactElement {
  const api = useApi();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((s) => s === params.get('status')) ?? 'waiting';
  const list = useQuery({ queryKey: ['interfaces', tab], queryFn: () => api.interfaces(tab) });
  const [asking, setAsking] = useState<{ step: InterfaceStep; v: InterfaceVersion }>();
  const rows = list.data ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListHeader title="Interfaces" />
      <ViewTabs<VersionStatus>
        value={tab}
        onChange={(status) => {
          setParams({ status });
        }}
        tabs={TABS.map((key) => ({ key, label: LABEL[key] }))}
      />
      {list.error ? (
        <div className="px-6 pt-3">
          <ErrorNote error={list.error} />
        </div>
      ) : null}
      <div className="pt-3">
        <DataTable<InterfaceVersion>
          label="Interfaces"
          rows={rows}
          loading={list.isLoading}
          rowKey={(v) => `${v.key}@${v.version}`}
          columns={[
            {
              key: 'name',
              label: 'Interface',
              cell: (v) => (
                <span className="font-semibold">
                  {v.manifest.name} <span className="ew-figures font-normal text-ink-muted">{v.version}</span>
                </span>
              ),
            },
            { key: 'publisher', label: 'Publisher', cell: (v) => <Person name={v.publisher} /> },
            {
              key: 'needs',
              label: 'Reads',
              cell: (v) =>
                Object.values(v.manifest.needs)
                  .map((n) => n.label)
                  .join(', '),
            },
            {
              key: 'sends',
              label: 'Sends',
              cell: (v) =>
                v.manifest.sends
                  ? Object.values(v.manifest.sends.fields)
                      .map((f) => f.label)
                      .join(', ')
                  : 'Nothing',
            },
            { key: 'size', label: 'Code', cell: (v) => <span className="ew-figures">{Math.round(v.bytes / 1024)} KB</span> },
            { key: 'when', label: 'Uploaded', cell: (v) => <span className="text-ink-muted">{when(v.uploadedAt)}</span> },
            {
              key: 'act',
              label: '',
              cell: (v) => (
                <span className="flex justify-end gap-2">
                  {STEPS[tab].map((step) => (
                    <Button
                      key={step}
                      size="sm"
                      variant={step === 'approve' ? 'default' : 'outline'}
                      onClick={() => {
                        setAsking({ step, v });
                      }}
                    >
                      {VERB[step]}
                    </Button>
                  ))}
                </span>
              ),
            },
          ]}
        />
      </div>
      {!list.isLoading && rows.length === 0 ? <p className="px-6 py-4 text-sm text-ink-muted">Nothing here.</p> : null}
      <ListFooter left="Each upload was signed by its publisher and passed the checks before it reached this list." />
      {asking ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setAsking(undefined);
          }}
          title={`${VERB[asking.step]} ${asking.v.manifest.name} ${asking.v.version}`}
          description={MEANS[asking.step]}
          confirm={VERB[asking.step]}
          destructive={asking.step !== 'approve'}
          onConfirm={async ({ reason }) => {
            await api.reviewInterface(asking.v.key, asking.v.version, asking.step, reason);
            await qc.invalidateQueries({ queryKey: ['interfaces'] });
          }}
        />
      ) : null}
    </div>
  );
}
