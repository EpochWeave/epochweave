import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, KeyRound, Pause, Star, StarOff, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { DiffEntry, Permissions, QueueItem, Version, VersionStatus } from '../api';
import {
  ActionBar,
  Block,
  Callout,
  ConfirmDialog,
  DataTable,
  DetailSection,
  ErrorNote,
  FieldRow,
  ListFooter,
  ListHeader,
  Loading,
  Panel,
  Person,
  Pill,
  RecordBody,
  RecordHeader,
  RecordTabs,
  StepList,
  Tiles,
  ViewTabs,
  moduleName,
  when,
  type Action,
  type StepItem,
  type Tone,
} from '../kit';
import { useApi } from '../session';

export const VERSION: Record<VersionStatus, { label: string; tone: Tone }> = {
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

const plural = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

/** "2 added, 1 changed" or, for a first version, what it adds. */
function changeText(v: QueueItem): string {
  const c = v.change;
  if (c.against === null) return `First version: ${plural(c.added, 'component')}`;
  const parts = [
    c.added > 0 ? `${String(c.added)} added` : '',
    c.changed > 0 ? `${String(c.changed)} changed` : '',
    c.removed > 0 ? `${String(c.removed)} removed` : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'Nothing changed';
}

function askPill(v: QueueItem): ReactElement {
  if (v.change.against === null) return <Pill tone="info">First version</Pill>;
  if (v.change.newPermissions.length > 0) return <Pill tone="attention">Asks for more</Pill>;
  return <Pill tone="settled">Nothing new asked</Pill>;
}

type Tab = VersionStatus | 'featured';

/** The review queue, as a list. */
export function Review(): ReactElement {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const tab = (['waiting', 'approved', 'rejected', 'pulled', 'featured'] as const).find((s) => s === params.get('status')) ?? 'waiting';
  const list = useQuery({ queryKey: ['queue', tab], queryFn: () => api.queue(tab) });
  const waiting = useQuery({ queryKey: ['queue', 'waiting'], queryFn: () => api.queue('waiting') });
  const rows = list.data ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListHeader title="Module review" />
      <ViewTabs<Tab>
        value={tab}
        onChange={(v) => {
          setParams({ status: v });
        }}
        tabs={[
          { key: 'waiting', label: 'Waiting', count: waiting.data?.length },
          { key: 'approved', label: 'Approved' },
          { key: 'rejected', label: 'Rejected' },
          { key: 'pulled', label: 'Pulled' },
          { key: 'featured', label: 'Featured' },
        ]}
      />
      {list.error ? (
        <div className="px-6 pt-3">
          <ErrorNote error={list.error} />
        </div>
      ) : null}
      {list.isLoading ? (
        <Loading />
      ) : (
        <div className="pt-3">
          <DataTable<QueueItem>
            label="Versions"
            rows={rows}
            rowKey={(v) => `${v.key}@${v.version}`}
            marked={(v) => tab === 'waiting' && rows[0] === v}
            columns={[
              {
                key: 'module',
                label: 'Module',
                cell: (v) => (
                  <Link to={`/modules/${v.key}/${v.version}`} className="font-semibold text-ink hover:underline">
                    {v.name} <span className="ew-figures font-normal text-ink-muted">{v.version}</span>
                  </Link>
                ),
              },
              { key: 'publisher', label: 'Publisher', cell: (v) => <Person name={v.publisher} /> },
              {
                key: 'label',
                label: 'Label',
                cell: (v) => (v.verified ? <Pill tone="settled">Verified</Pill> : <Pill tone="neutral">Community</Pill>),
              },
              { key: 'ask', label: 'Permissions', cell: askPill },
              { key: 'what', label: 'What changed', cell: (v) => <span className="text-neutral-ink">{changeText(v)}</span> },
              {
                key: 'when',
                label: tab === 'waiting' ? 'Uploaded' : 'Status',
                cell: (v) =>
                  tab === 'waiting' ? (
                    <span className="text-ink-muted">{when(v.uploadedAt)}</span>
                  ) : (
                    <Pill tone={VERSION[v.status].tone}>{VERSION[v.status].label}</Pill>
                  ),
              },
            ]}
          />
        </div>
      )}
      {!list.isLoading && rows.length === 0 ? <p className="px-6 py-4 text-sm text-ink-muted">Nothing here.</p> : null}
      <ListFooter left="Every version passed the checks and a trial install before it reached this list." />
    </div>
  );
}

type VTab = 'changed' | 'may' | 'checks' | 'listing';

const MARK: Record<'added' | 'changed' | 'removed', { sign: string; cls: string; word: string }> = {
  added: { sign: '+', cls: 'bg-settled-soft text-settled', word: 'Added' },
  changed: { sign: '~', cls: 'bg-info-soft text-info', word: 'Changed' },
  removed: { sign: '−', cls: 'bg-refused-soft text-refused', word: 'Removed' },
};

function DiffRow({ e, kind, flagged }: { e: DiffEntry; kind: keyof typeof MARK; flagged: boolean }): ReactElement {
  const m = MARK[kind];
  return (
    <div className="grid grid-cols-[28px_92px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2">
      <span
        aria-label={m.word}
        className={`grid size-[22px] place-items-center rounded-md font-bold ${flagged ? 'bg-attention-soft text-attention' : m.cls}`}
      >
        {m.sign}
      </span>
      <span className="text-ink-muted">{e.type}</span>
      <span className="truncate text-ink">{e.label}</span>
      <code className="truncate text-xs text-ink-muted">{e.id.slice(e.id.indexOf(':') + 1)}</code>
    </div>
  );
}

/** One version, laid out like a record page: the review steps and facts on the left, what changed on the right. */
export function VersionPage(): ReactElement {
  const { key = '', version = '' } = useParams();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const data = useQuery({ queryKey: ['version', key, version], queryFn: () => api.version(key, version) });
  const waiting = useQuery({ queryKey: ['queue', 'waiting'], queryFn: () => api.queue('waiting') });
  const [tab, setTab] = useState<VTab>('changed');
  const [all, setAll] = useState(false);
  const [dialog, setDialog] = useState<'approve' | 'reject' | 'pull' | 'feature' | 'unfeature' | undefined>(undefined);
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
  const { version: v, diff, history, installs, publisher } = data.data;
  const lines = permissionLines(v.permissions);
  const errors = v.report.issues.filter((i) => i.severity === 'error');
  const warnings = v.report.issues.filter((i) => i.severity === 'warning');
  const q = waiting.data ?? [];
  const at = q.findIndex((x) => x.key === v.key && x.version === v.version);
  const link = (x: Version | undefined) => (x !== undefined ? `/modules/${x.key}/${x.version}` : undefined);
  const flaggedExt = (e: DiffEntry) => e.type === 'extension' || e.type === 'plugin';
  const components = diff.added.length + diff.changed.length + diff.unchanged;
  const steps: StepItem[] = [
    { label: `Uploaded, signed by ${v.publisher}`, note: when(v.uploadedAt), state: 'done' },
    {
      label: 'Checks and trial install passed',
      note: `${plural(components, 'component')}, ${plural(diff.examples, 'model example')} ran`,
      state: 'done',
    },
    v.status === 'waiting'
      ? {
          label: 'Your review',
          state: 'here',
          box: {
            title: 'Before you approve',
            lines: [
              diff.removed.length === 0
                ? { text: 'Nothing removed', ok: true }
                : { text: `${plural(diff.removed.length, 'component')} removed`, ok: false },
              ...diff.newPermissions.map((p) => ({
                text: `${p}: new${diff.against !== null ? ` since ${diff.against}` : ''}`,
                ok: false as const,
              })),
              { text: 'Summary matches what it does', ok: false },
            ],
          },
        }
      : {
          label: VERSION[v.status].label,
          note: v.reviewedAt !== null ? `${when(v.reviewedAt)}${v.reason !== null ? `: ${v.reason}` : ''}` : undefined,
          state: 'done',
        },
    { label: 'Signed and listed', state: v.status === 'approved' ? 'here' : 'next' },
  ];
  const actions: Action[] =
    v.status === 'waiting'
      ? [
          {
            label: 'Approve',
            icon: Check,
            tone: 'primary',
            onSelect: () => {
              setDialog('approve');
            },
          },
          {
            label: 'Reject',
            icon: X,
            onSelect: () => {
              setDialog('reject');
            },
          },
        ]
      : v.status === 'approved'
        ? [
            v.featured
              ? {
                  label: 'Stop featuring',
                  icon: StarOff,
                  onSelect: () => {
                    setDialog('unfeature');
                  },
                }
              : {
                  label: 'Feature',
                  icon: Star,
                  tone: 'primary',
                  onSelect: () => {
                    setDialog('feature');
                  },
                },
            {
              label: 'Pull version',
              icon: Pause,
              tone: 'danger',
              onSelect: () => {
                setDialog('pull');
              },
            },
          ]
        : [];
  const shown = (list: DiffEntry[]) => (all ? list : list.slice(0, 8));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RecordHeader
        crumbs={[{ label: 'Module review', to: '/modules' }, { label: `${v.name} ${v.version}` }]}
        title={
          <>
            {v.name} <span className="font-medium text-ink-muted">{v.version}</span>
          </>
        }
        status={<Pill tone={VERSION[v.status].tone}>{VERSION[v.status].label}</Pill>}
        {...(at >= 0
          ? { position: { label: `${String(at + 1)} of ${String(q.length)} waiting`, prev: link(q[at - 1]), next: link(q[at + 1]) } }
          : {})}
        actions={actions.length > 0 ? <ActionBar actions={actions} /> : undefined}
      />
      <RecordBody
        aside={
          <>
            <DetailSection title="Review">
              <StepList label="Review steps" steps={steps} />
            </DetailSection>
            <DetailSection title="Version">
              <FieldRow label="Publisher">
                {publisher !== null ? (
                  <Link to={`/publishers/${publisher.id}`} className="hover:underline">
                    <Person name={v.publisher} size="sm" />
                  </Link>
                ) : (
                  <Person name={v.publisher} size="sm" />
                )}
              </FieldRow>
              <FieldRow label="Label">
                {publisher?.verified === true ? <Pill tone="settled">Verified</Pill> : <Pill tone="neutral">Community</Pill>}
              </FieldRow>
              <FieldRow label="Module key">
                <code className="text-[12.5px]">{v.key}</code>
              </FieldRow>
              <FieldRow label="In use">{installs === 0 ? 'No workspaces yet' : plural(installs, 'workspace')}</FieldRow>
              <FieldRow label="Category">{v.categories.length > 0 ? v.categories.map(moduleName).join(', ') : 'None'}</FieldRow>
              <FieldRow label="Digest">
                <code className="text-xs text-ink-muted">{`${v.digest.slice(0, 13)}…${v.digest.slice(-3)}`}</code>
              </FieldRow>
            </DetailSection>
          </>
        }
      >
        <RecordTabs<VTab>
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'changed', label: 'What changed' },
            { key: 'may', label: 'What it may do' },
            { key: 'checks', label: 'Checks' },
            { key: 'listing', label: 'Listing' },
          ]}
        />
        {tab === 'changed' ? (
          <>
            {diff.newPermissions.length > 0 ? (
              <Callout
                icon={KeyRound}
                title={diff.against !== null ? `Asks for more than ${diff.against} did` : 'What this first version asks for'}
              >
                {diff.newPermissions.map((l) => l.charAt(0).toUpperCase() + l.slice(1)).join('; ')}.{' '}
                {diff.against !== null
                  ? 'Workspaces that upgrade are told before it applies.'
                  : 'Workspaces see this before they install it.'}
              </Callout>
            ) : null}
            <Tiles
              items={[
                { label: 'Added', value: diff.added.length },
                { label: 'Changed', value: diff.changed.length },
                { label: 'Removed', value: diff.removed.length },
                { label: 'Workspaces using it', value: installs },
              ]}
            />
            <div className="grid min-w-0 gap-[18px] xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
              <Block title={diff.against !== null ? `Since ${diff.against}` : 'What it adds'}>
                <Panel
                  footer={
                    <>
                      <span>
                        {diff.against === null
                          ? `${plural(diff.added.length, 'component')} in all`
                          : `${plural(diff.unchanged, 'component')} unchanged`}
                      </span>
                      {diff.added.length + diff.changed.length + diff.removed.length > 8 ? (
                        <button
                          type="button"
                          className="font-semibold text-attention hover:underline"
                          onClick={() => {
                            setAll(!all);
                          }}
                        >
                          {all ? 'Show fewer' : `Show all ${String(diff.added.length + diff.changed.length + diff.removed.length)}`}
                        </button>
                      ) : null}
                    </>
                  }
                >
                  {shown(diff.added).map((e) => (
                    <DiffRow key={`a-${e.id}`} e={e} kind="added" flagged={flaggedExt(e)} />
                  ))}
                  {shown(diff.changed).map((e) => (
                    <DiffRow key={`c-${e.id}`} e={e} kind="changed" flagged={flaggedExt(e)} />
                  ))}
                  {shown(diff.removed).map((e) => (
                    <DiffRow key={`r-${e.id}`} e={e} kind="removed" flagged={false} />
                  ))}
                  {diff.added.length + diff.changed.length + diff.removed.length === 0 ? (
                    <p className="px-3 py-2 text-sm text-ink-muted">Nothing changed.</p>
                  ) : null}
                </Panel>
              </Block>
              <Block title={`${v.publisher} before`}>
                {history.length === 0 ? (
                  <p className="text-sm text-ink-muted">Their first upload.</p>
                ) : (
                  <Panel>
                    {history.slice(0, 6).map((h) => (
                      <Link
                        key={`${h.key}@${h.version}`}
                        to={`/modules/${h.key}/${h.version}`}
                        className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-sunken"
                      >
                        <span className="truncate font-medium text-ink">{h.key === v.key ? h.version : `${h.name} ${h.version}`}</span>
                        <Pill tone={VERSION[h.status].tone}>
                          {h.status === 'waiting' ? 'Waiting' : `${VERSION[h.status].label}, ${when(h.reviewedAt ?? h.uploadedAt)}`}
                        </Pill>
                      </Link>
                    ))}
                  </Panel>
                )}
                <p className="text-xs leading-relaxed text-ink-muted">
                  {publisher?.verified === true
                    ? 'Verified by two reviewers.'
                    : `Vouched for by ${String(publisher?.endorsements ?? 0)} of the 2 reviewers needed to verify.`}
                  {history.find((h) => h.status === 'rejected' && h.reason !== null)
                    ? ` ${history.find((h) => h.status === 'rejected')?.version ?? ''} was rejected: ${history.find((h) => h.status === 'rejected')?.reason ?? ''}`
                    : ''}
                </p>
              </Block>
            </div>
          </>
        ) : null}
        {tab === 'may' ? (
          <Block title="What it may do">
            <Panel>
              {lines.map((l) => (
                <p key={l} className="px-3 py-2 text-ink">
                  {l}
                </p>
              ))}
            </Panel>
          </Block>
        ) : null}
        {tab === 'checks' ? (
          <Block title="Checks">
            <Panel>
              <p className="flex items-center gap-2 px-3 py-2 text-ink">
                <Check aria-hidden className="size-4 text-settled" />
                {v.report.ok ? 'Passed every check, including a trial install that ran its model examples.' : 'Did not pass.'}
              </p>
              {[...errors, ...warnings].map((i, n) => (
                <p key={n} className={i.severity === 'error' ? 'px-3 py-2 text-refused' : 'px-3 py-2 text-ink-muted'}>
                  {i.message}
                </p>
              ))}
            </Panel>
          </Block>
        ) : null}
        {tab === 'listing' ? (
          <Block title="How workspaces see it">
            <Panel>
              <div className="flex flex-col gap-1 px-3 py-3">
                <p className="font-semibold text-ink">{v.name}</p>
                {v.summary !== null ? <p className="text-ink">{v.summary}</p> : null}
                <p className="whitespace-pre-line text-ink-muted">{v.description}</p>
              </div>
            </Panel>
          </Block>
        ) : null}
      </RecordBody>
      <ConfirmDialog
        open={dialog === 'approve'}
        onOpenChange={(o) => {
          setDialog(o ? 'approve' : undefined);
        }}
        title={`Approve ${v.name} ${v.version}?`}
        description="The registry signs it and every workspace can install it."
        confirm="Approve"
        confirmIcon={Check}
        onConfirm={({ reason }) =>
          api.review(v.key, v.version, 'approve', reason).then(async () => {
            await done();
            const next = q[at + 1] ?? q[at - 1];
            if (next !== undefined) void navigate(`/modules/${next.key}/${next.version}`);
          })
        }
      />
      <ConfirmDialog
        open={dialog === 'reject'}
        onOpenChange={(o) => {
          setDialog(o ? 'reject' : undefined);
        }}
        title={`Reject ${v.name} ${v.version}?`}
        description="The publisher sees your reason, so say what to fix."
        confirm="Reject"
        confirmIcon={X}
        reasonHint="shown to the publisher"
        destructive
        onConfirm={({ reason }) => api.review(v.key, v.version, 'reject', reason).then(done)}
      />
      <ConfirmDialog
        open={dialog === 'pull'}
        onOpenChange={(o) => {
          setDialog(o ? 'pull' : undefined);
        }}
        title={`Pull ${v.name} ${v.version}?`}
        description="No new installs or upgrades. Workspaces that have it keep it and see your reason."
        confirm="Pull version"
        confirmIcon={Pause}
        reasonHint="shown to workspaces that have it"
        code
        destructive
        onConfirm={({ reason, code }) => api.review(v.key, v.version, 'pull', reason, code).then(done)}
      />
      <ConfirmDialog
        open={dialog === 'feature' || dialog === 'unfeature'}
        onOpenChange={(o) => {
          if (!o) setDialog(undefined);
        }}
        title={dialog === 'feature' ? `Feature ${v.name} in the catalog?` : `Stop featuring ${v.name}?`}
        description={
          dialog === 'feature'
            ? "Featured modules are shown first in every workspace's Modules page."
            : 'It goes back among the others, by name.'
        }
        confirm={dialog === 'feature' ? 'Feature' : 'Stop featuring'}
        confirmIcon={dialog === 'feature' ? Star : StarOff}
        onConfirm={({ reason }) => api.feature(v.key, dialog === 'feature', reason).then(done)}
      />
    </div>
  );
}
