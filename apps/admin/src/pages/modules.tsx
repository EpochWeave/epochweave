import { Button, StatusBadge, ToggleGroup, ToggleGroupItem, formatDate, formatDateTime } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { Permissions, Version, VersionStatus } from '../api';
import { useApi } from '../session';
import { ActionDialog, ErrorNote, Facts, Loading, PageHeader, Section } from '../ui';

export const VERSION: Record<VersionStatus, { label: string; tone: 'neutral' | 'settled' | 'attention' | 'refused' }> = {
  waiting: { label: 'Waiting for review', tone: 'attention' },
  approved: { label: 'Approved', tone: 'settled' },
  rejected: { label: 'Rejected', tone: 'refused' },
  pulled: { label: 'Pulled', tone: 'refused' },
};

export function permissionLines(p: Permissions): string[] {
  return [
    ...p.objects.map((o) => `Adds ${o}`),
    ...p.changes.map((o) => `Changes ${o}`),
    ...p.extensions.map(
      (e) => `Runs code at ${e.point}${e.object ? ` on ${e.object}` : ''}${e.reads.length ? `, reading ${e.reads.join(', ')}` : ''}`,
    ),
    ...p.requires.map((o) => `Needs ${o}`),
    ...p.listens.map((o) => `Listens to ${o}`),
    ...p.publishes.map((o) => `Publishes ${o}`),
  ];
}

export function VersionList({ versions, empty }: { versions: readonly Version[]; empty: string }): ReactElement {
  if (versions.length === 0) return <p className="text-sm text-ink-muted">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y divide-hairline">
      {versions.map((v) => (
        <li key={`${v.key}@${v.version}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
          <Link to={`/modules/${v.key}/${v.version}`} className="font-medium text-ink hover:underline">
            {v.name} <span className="text-ink-muted tabular-nums">{v.version}</span>
          </Link>
          <span className="text-ink-muted">
            {v.publisher}, uploaded {formatDate(v.uploadedAt.slice(0, 10))}
          </span>
          <StatusBadge tone={VERSION[v.status].tone}>{VERSION[v.status].label}</StatusBadge>
        </li>
      ))}
    </ul>
  );
}

/** The review queue, by status. */
export function Review(): ReactElement {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const status = (['waiting', 'approved', 'rejected', 'pulled'] as const).find((s) => s === params.get('status')) ?? 'waiting';
  const list = useQuery({ queryKey: ['queue', status], queryFn: () => api.queue(status) });
  return (
    <>
      <PageHeader title="Module review" />
      <div className="flex flex-col gap-4 px-6 py-5">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label="Show versions"
          value={status}
          onValueChange={(v) => {
            if (v) setParams({ status: v });
          }}
        >
          {(['waiting', 'approved', 'rejected', 'pulled'] as const).map((s) => (
            <ToggleGroupItem key={s} value={s}>
              {VERSION[s].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {list.error ? <ErrorNote error={list.error} /> : null}
        {list.isLoading ? <Loading /> : <VersionList versions={list.data ?? []} empty="Nothing here." />}
      </div>
    </>
  );
}

/** One version: what it may do, what changed since the last approved one, the checks, and the publisher's history. */
export function VersionPage(): ReactElement {
  const { key = '', version = '' } = useParams();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const data = useQuery({ queryKey: ['version', key, version], queryFn: () => api.version(key, version) });
  const [dialog, setDialog] = useState<'approve' | 'reject' | 'pull' | 'feature' | undefined>(undefined);
  const done = async () => {
    await qc.invalidateQueries({ queryKey: ['version', key, version] });
    await qc.invalidateQueries({ queryKey: ['queue'] });
  };
  if (data.isLoading) return <Loading />;
  if (data.error || !data.data)
    return (
      <div className="p-6">
        <ErrorNote error={data.error} />
      </div>
    );
  const { version: v, diff, history } = data.data;
  const errors = v.report.issues.filter((i) => i.severity === 'error');
  const warnings = v.report.issues.filter((i) => i.severity === 'warning');
  const lines = permissionLines(v.permissions);
  return (
    <>
      <PageHeader
        context={
          <Link to="/modules" className="hover:text-ink hover:underline">
            Module review
          </Link>
        }
        title={`${v.name} ${v.version}`}
        actions={
          <>
            {v.status === 'waiting' ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setDialog('reject');
                  }}
                >
                  Reject
                </Button>
                <Button
                  onClick={() => {
                    setDialog('approve');
                  }}
                >
                  Approve
                </Button>
              </>
            ) : null}
            {v.status === 'approved' ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setDialog('feature');
                  }}
                >
                  Feature in the catalog
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setDialog('pull');
                  }}
                >
                  Pull version
                </Button>
              </>
            ) : null}
          </>
        }
      />
      <div className="grid gap-8 px-6 py-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-8">
          <Section title="About this version">
            <Facts
              items={[
                [
                  'Status',
                  <StatusBadge key="s" tone={VERSION[v.status].tone}>
                    {VERSION[v.status].label}
                  </StatusBadge>,
                ],
                ['Publisher', v.publisher],
                [
                  'Module key',
                  <code key="k" className="text-[13px]">
                    {v.key}
                  </code>,
                ],
                ['Uploaded', formatDateTime(v.uploadedAt)],
                ...(v.reviewedAt !== null ? [['Reviewed', formatDateTime(v.reviewedAt)] as [string, string]] : []),
                ...(v.reason !== null ? [['Reason', v.reason] as [string, string]] : []),
                [
                  'Digest',
                  <code key="d" className="break-all text-[12px]">
                    {v.digest}
                  </code>,
                ],
              ]}
            />
          </Section>
          <Section title="What it may do">
            <ul aria-label="What it may do" className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink">
              {lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Section>
          <Section title={diff.against === null ? 'What it adds (first version)' : `What changed since ${diff.against}`}>
            {diff.newPermissions.length > 0 ? (
              <div role="alert" className="rounded-control border border-attention/30 bg-attention-soft px-3 py-2 text-sm text-attention">
                <p className="font-medium">Asks for more than before</p>
                <ul className="list-disc pl-5">
                  {diff.newPermissions.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </div>
            ) : diff.against !== null ? (
              <p className="text-sm text-ink-muted">Asks for nothing new.</p>
            ) : null}
            <Change title="Added" ids={diff.added} />
            <Change title="Changed" ids={diff.changed} />
            <Change title="Removed" ids={diff.removed} />
          </Section>
          <Section title="Checks">
            <p className="text-sm text-ink">
              {v.report.ok ? 'Passed every check, including a trial install that ran its model examples.' : 'Did not pass.'}
            </p>
            {[...errors, ...warnings].length > 0 ? (
              <ul className="list-disc pl-5 text-sm">
                {[...errors, ...warnings].map((i, n) => (
                  <li key={n} className={i.severity === 'error' ? 'text-refused' : 'text-ink-muted'}>
                    {i.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </Section>
        </div>
        <Section title="This publisher's other versions">
          <VersionList versions={history} empty="None yet." />
        </Section>
      </div>
      <ActionDialog
        open={dialog === 'approve'}
        onOpenChange={(o) => {
          setDialog(o ? 'approve' : undefined);
        }}
        title={`Approve ${v.name} ${v.version}?`}
        description="The registry signs it and every workspace can install it."
        confirm="Approve"
        onConfirm={({ reason }) => api.review(v.key, v.version, 'approve', reason).then(done)}
      />
      <ActionDialog
        open={dialog === 'reject'}
        onOpenChange={(o) => {
          setDialog(o ? 'reject' : undefined);
        }}
        title={`Reject ${v.name} ${v.version}?`}
        description="The publisher sees your reason, so say what to fix."
        confirm="Reject"
        destructive
        onConfirm={({ reason }) => api.review(v.key, v.version, 'reject', reason).then(done)}
      />
      <ActionDialog
        open={dialog === 'pull'}
        onOpenChange={(o) => {
          setDialog(o ? 'pull' : undefined);
        }}
        title={`Pull ${v.name} ${v.version}?`}
        description="No new installs or upgrades. Workspaces that have it keep it and see your reason."
        confirm="Pull version"
        code
        destructive
        onConfirm={({ reason, code }) => api.review(v.key, v.version, 'pull', reason, code).then(done)}
      />
      <ActionDialog
        open={dialog === 'feature'}
        onOpenChange={(o) => {
          setDialog(o ? 'feature' : undefined);
        }}
        title={`Feature ${v.name} in the catalog?`}
        description="Featured modules are shown first in every workspace's Modules page."
        confirm="Feature"
        onConfirm={({ reason }) => api.feature(v.key, true, reason).then(() => navigate('/modules?status=approved'))}
      />
    </>
  );
}

function Change({ title, ids }: { title: string; ids: readonly string[] }): ReactElement | null {
  if (ids.length === 0) return null;
  return (
    <div className="text-sm">
      <p className="font-medium text-ink">
        {title} ({ids.length})
      </p>
      <ul className="flex flex-col text-[13px] text-ink-muted">
        {ids.map((id) => (
          <li key={id}>
            <code>{id}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}
