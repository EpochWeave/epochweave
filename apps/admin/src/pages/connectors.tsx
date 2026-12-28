import { Button, FormField, Input, OptionSelect, SimpleDialog, Textarea, cn } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FileUp, KeyRound, Pause, Play, Plus, Save, Star, StarOff, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { ConnectorDefinition, ConnectorIssue, ConnectorListing, ConnectorStatus, ConnectorVersion, TrialResult } from '../api';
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
  Panel,
  Person,
  Pill,
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordTabs,
  StepList,
  ViewTabs,
  when,
  type Action,
  type StepItem,
  type Tone,
} from '../kit';
import { useApi } from '../session';

export const CONNECTOR_STATUS: Record<ConnectorStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'info' },
  waiting: { label: 'Waiting for review', tone: 'attention' },
  approved: { label: 'Published', tone: 'settled' },
  rejected: { label: 'Rejected', tone: 'refused' },
  pulled: { label: 'Pulled', tone: 'refused' },
};

const SIGN_IN: Record<string, string> = {
  none: 'Nothing to enter',
  apiKey: 'API key',
  bearer: 'Token',
  basic: 'User name and password',
  oauth2: 'Sign in at the service',
  tokenExchange: 'Keys exchanged for a token',
};

/** A connector's logo, or its first letter on its colour. */
function Logo({ name, logo, accent, size = 28 }: { name: string; logo?: string | undefined; accent?: string | undefined; size?: number }) {
  return logo !== undefined ? (
    <img src={logo} alt="" width={size} height={size} className="shrink-0 rounded-md object-contain" />
  ) : (
    <span
      aria-hidden
      style={{ width: size, height: size, ...(accent !== undefined ? { background: accent } : {}) }}
      className={cn(
        'grid shrink-0 place-items-center rounded-md text-[13px] font-bold',
        accent !== undefined ? 'text-white' : 'bg-sunken text-ink',
      )}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

function testPill(v: ConnectorVersion): ReactElement {
  if (v.test === null) return <Pill tone="neutral">Not tested</Pill>;
  if (!v.test.current) return <Pill tone="neutral">Changed since the test</Pill>;
  return v.test.ok ? <Pill tone="settled">Test passed</Pill> : <Pill tone="refused">Test failed</Pill>;
}

function appPill(c: ConnectorListing): ReactElement {
  if (c.signIn !== 'oauth2') return <span className="text-ink-muted">Not needed</span>;
  return c.oauthApp !== null ? <Pill tone="settled">Set</Pill> : <Pill tone="attention">Needed</Pill>;
}

type Tab = 'all' | 'waiting' | 'draft';

/** Every connector the registry holds: EpochWeave's and publishers', with what each still needs. */
export function Connectors(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (['all', 'waiting', 'draft'] as const).find((s) => s === params.get('show')) ?? 'all';
  const all = useQuery({ queryKey: ['connectors'], queryFn: () => api.connectors() });
  const waiting = useQuery({ queryKey: ['connector-queue', 'waiting'], queryFn: () => api.connectorQueue('waiting') });
  const drafts = useQuery({ queryKey: ['connector-queue', 'draft'], queryFn: () => api.connectorQueue('draft') });
  const queue = tab === 'waiting' ? waiting : drafts;
  const error = tab === 'all' ? all.error : queue.error;
  const loading = tab === 'all' ? all.isLoading : queue.isLoading;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListHeader
        title="Connectors"
        actions={
          <Button
            className="h-[34px] rounded-[9px] px-3"
            onClick={() => {
              void navigate('/connectors/new');
            }}
          >
            <Plus aria-hidden />
            New connector
          </Button>
        }
      />
      <ViewTabs<Tab>
        value={tab}
        onChange={(v) => {
          setParams({ show: v });
        }}
        tabs={[
          { key: 'all', label: 'All', count: all.data?.length },
          { key: 'waiting', label: 'Waiting for review', count: waiting.data?.length },
          { key: 'draft', label: 'Drafts', count: drafts.data?.length },
        ]}
      />
      {error ? (
        <div className="px-6 pt-3">
          <ErrorNote error={error} />
        </div>
      ) : null}
      {tab === 'all' ? (
        <div className="pt-3">
          <DataTable<ConnectorListing>
            label="Connectors"
            rows={all.data ?? []}
            loading={loading}
            rowKey={(c) => c.key}
            columns={[
              {
                key: 'name',
                label: 'Connector',
                cell: (c) => (
                  <Link to={`/connectors/${c.key}`} className="flex items-center gap-2.5 hover:underline">
                    <Logo name={c.name} logo={c.logo} accent={c.accent} />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{c.name}</span>
                      <span className="block truncate text-xs text-ink-muted">{c.summary}</span>
                    </span>
                  </Link>
                ),
              },
              { key: 'publisher', label: 'Publisher', cell: (c) => <Person name={c.publisher} size="sm" /> },
              {
                key: 'published',
                label: 'Workspaces get',
                cell: (c) =>
                  c.published !== null ? (
                    <span className="ew-figures text-ink">
                      {c.published}
                      {c.featured ? <Star aria-label="Featured" className="ml-1.5 inline size-3.5 text-attention" /> : null}
                    </span>
                  ) : (
                    <span className="text-ink-muted">Not published</span>
                  ),
              },
              {
                key: 'newest',
                label: 'Newest version',
                cell: (c) =>
                  c.newest.version === c.published ? (
                    <span className="text-ink-muted">Same</span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <span className="ew-figures">{c.newest.version}</span>
                      <Pill tone={CONNECTOR_STATUS[c.newest.status].tone}>{CONNECTOR_STATUS[c.newest.status].label}</Pill>
                    </span>
                  ),
              },
              { key: 'signIn', label: 'Sign-in', cell: (c) => <span className="text-neutral-ink">{SIGN_IN[c.signIn] ?? c.signIn}</span> },
              { key: 'app', label: 'Sign-in app', cell: appPill },
            ]}
          />
          {!loading && (all.data ?? []).length === 0 ? (
            <p className="px-6 py-4 text-sm text-ink-muted">
              No connectors yet. Make one, import an API description, or open a connector file.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="pt-3">
          <DataTable<ConnectorVersion>
            label="Versions"
            rows={queue.data ?? []}
            loading={loading}
            rowKey={(v) => `${v.key}@${v.version}`}
            columns={[
              {
                key: 'name',
                label: 'Connector',
                cell: (v) => (
                  <Link to={`/connectors/${v.key}?v=${v.version}`} className="font-semibold text-ink hover:underline">
                    {v.definition.name} <span className="ew-figures font-normal text-ink-muted">{v.version}</span>
                  </Link>
                ),
              },
              { key: 'publisher', label: 'Publisher', cell: (v) => <Person name={v.publisher} size="sm" /> },
              { key: 'test', label: 'Test', cell: testPill },
              {
                key: 'what',
                label: 'Does',
                cell: (v) => (
                  <span className="text-neutral-ink">
                    {String(v.definition.actions?.length ?? 0)} actions, {String(v.definition.triggers?.length ?? 0)} triggers
                  </span>
                ),
              },
              { key: 'when', label: 'Uploaded', cell: (v) => <span className="text-ink-muted">{when(v.uploadedAt)}</span> },
            ]}
          />
          {(queue.data ?? []).length === 0 ? <p className="px-6 py-4 text-sm text-ink-muted">Nothing here.</p> : null}
        </div>
      )}
      <ListFooter left="Workspaces only see a version after it passed a test against the service here and was published or approved." />
    </div>
  );
}

const STARTER = {
  schema: 1,
  key: 'my-service',
  version: '1.0.0',
  name: 'My service',
  summary: 'What people use it for, in one line',
  category: 'other',
  baseUrl: 'https://api.example.com',
  fields: [{ key: 'apiKey', label: 'API key', type: 'secret', required: true }],
  auth: { type: 'apiKey', in: 'header', name: 'Authorization', value: 'Bearer {{fields.apiKey}}' },
  actions: [{ key: 'me', name: 'Get my account', kind: 'read', request: { method: 'GET', path: '/me' } }],
  test: { request: { method: 'GET', path: '/me' } },
};

const pretty = (v: unknown): string => JSON.stringify(v, null, 2);

function parse(text: string): { value?: unknown; error?: string } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Not JSON' };
  }
}

type PTab = 'definition' | 'test' | 'versions' | 'app';
type Dialog = 'save' | 'publish' | 'approve' | 'reject' | 'pull' | 'feature' | 'delete' | 'app' | 'removeApp' | 'import';

/** One connector: its definition, a test against the service, its versions and its sign-in app. */
export function ConnectorPage(): ReactElement {
  const { key = '' } = useParams();
  const isNew = key === 'new';
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const data = useQuery({ queryKey: ['connector', key], queryFn: () => api.connector(key), enabled: !isNew });
  const versions = data.data?.versions ?? [];
  const picked = versions.find((v) => v.version === params.get('v')) ?? versions[0];
  const [tab, setTab] = useState<PTab>('definition');
  const [text, setText] = useState(isNew ? pretty(STARTER) : '');
  const [loadedFrom, setLoadedFrom] = useState<string | undefined>(undefined);
  const [issues, setIssues] = useState<ConnectorIssue[] | undefined>(undefined);
  const [dialog, setDialog] = useState<Dialog | undefined>(undefined);
  const [fileError, setFileError] = useState<unknown>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);

  // Load the picked version's definition into the editor once per version.
  const pickedId = picked !== undefined ? `${picked.key}@${picked.version}` : undefined;
  useEffect(() => {
    if (picked !== undefined && loadedFrom !== pickedId) {
      setText(pretty(picked.definition));
      setLoadedFrom(pickedId);
    }
  }, [picked, pickedId, loadedFrom]);

  // Check the definition as it is typed.
  const parsed = parse(text);
  useEffect(() => {
    if (parsed.value === undefined) return;
    const t = setTimeout(() => {
      api.checkConnector(parsed.value).then(
        (r) => {
          setIssues(r.issues);
        },
        () => undefined,
      );
    }, 400);
    return () => {
      clearTimeout(t);
    };
  }, [text]);

  const done = async () => {
    await qc.invalidateQueries({ queryKey: ['connector', key] });
    await qc.invalidateQueries({ queryKey: ['connectors'] });
    await qc.invalidateQueries({ queryKey: ['connector-queue'] });
  };

  if (!isNew && data.isLoading) return <RecordLoading crumb="Connectors" />;
  if (!isNew && (data.error || !data.data))
    return (
      <div className="p-6">
        <ErrorNote error={data.error} />
      </div>
    );
  const listing = data.data?.listing;
  const draftDef = (parsed.value ?? {}) as Partial<ConnectorDefinition>;
  const name = listing?.name ?? draftDef.name ?? 'New connector';
  const dirty = picked === undefined || text !== pretty(picked.definition);
  const ok = parsed.value !== undefined && issues !== undefined && issues.length === 0;
  const official = listing === undefined || listing.official;
  const passed = picked?.test?.ok === true && picked.test.current;

  const actions: Action[] = [];
  if (dirty && official)
    actions.push({
      label: 'Save draft',
      icon: Save,
      tone: 'primary',
      disabled: !ok,
      onSelect: () => {
        setDialog('save');
      },
    });
  else if (picked?.status === 'draft')
    actions.push({
      label: 'Publish',
      icon: Upload,
      tone: 'primary',
      disabled: !passed,
      onSelect: () => {
        setDialog('publish');
      },
    });
  else if (picked?.status === 'waiting')
    actions.push(
      {
        label: 'Approve',
        icon: Check,
        tone: 'primary',
        disabled: !passed,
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
    );
  else if (picked?.status === 'approved' && listing !== undefined)
    actions.push(
      {
        label: listing.featured ? 'Stop featuring' : 'Feature',
        icon: listing.featured ? StarOff : Star,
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
    );
  const more: Action[] = [];
  if (picked?.status === 'draft' && !dirty)
    more.push({
      label: 'Delete this draft',
      icon: Trash2,
      tone: 'danger',
      onSelect: () => {
        setDialog('delete');
      },
    });

  const steps: StepItem[] =
    picked === undefined
      ? [
          { label: 'Write or import it', state: 'here' },
          { label: 'Test it against the service', state: 'next' },
          { label: 'Publish', state: 'next' },
        ]
      : [
          {
            label: picked.status === 'draft' || official ? 'Draft saved' : `Uploaded by ${picked.publisher}`,
            note: when(picked.updatedAt),
            state: 'done',
          },
          passed
            ? { label: 'Test passed', note: `${picked.test?.by ?? ''}, ${when(picked.test?.at ?? picked.updatedAt)}`, state: 'done' }
            : {
                label: 'Test it against the service',
                note: picked.test !== null ? picked.test.detail : undefined,
                state: picked.status === 'draft' || picked.status === 'waiting' ? 'here' : 'next',
              },
          picked.status === 'approved'
            ? { label: 'Published and signed', note: picked.reviewedAt !== null ? when(picked.reviewedAt) : undefined, state: 'done' }
            : picked.status === 'rejected' || picked.status === 'pulled'
              ? { label: CONNECTOR_STATUS[picked.status].label, note: picked.reason ?? undefined, state: 'done' }
              : { label: picked.status === 'waiting' ? 'Approve' : 'Publish', state: passed ? 'here' : 'next' },
        ];

  const openFile = (f: File | undefined) => {
    if (f === undefined) return;
    setFileError(undefined);
    void f
      .text()
      .then((t) => api.readConnectorFile(t))
      .then(
        (d) => {
          setText(pretty(d));
          setTab('definition');
        },
        (e: unknown) => {
          setFileError(e);
        },
      );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RecordHeader
        crumbs={[{ label: 'Connectors', to: '/connectors' }, { label: name }]}
        title={
          <span className="flex items-center gap-2.5">
            <Logo name={name} logo={listing?.logo ?? draftDef.logo} accent={listing?.accent ?? draftDef.accent} size={30} />
            {name} {picked !== undefined ? <span className="font-medium text-ink-muted">{picked.version}</span> : null}
          </span>
        }
        status={
          picked !== undefined ? (
            <Pill tone={CONNECTOR_STATUS[picked.status].tone}>{CONNECTOR_STATUS[picked.status].label}</Pill>
          ) : (
            <Pill tone="info">Not saved</Pill>
          )
        }
        actions={actions.length + more.length > 0 ? <ActionBar actions={actions} more={more} /> : undefined}
      />
      <RecordBody
        aside={
          <>
            <DetailSection title="Publishing">
              <StepList label="Publishing steps" steps={steps} />
            </DetailSection>
            {listing !== undefined ? (
              <DetailSection title="Connector">
                <FieldRow label="Publisher">
                  <Person name={listing.publisher} size="sm" />
                </FieldRow>
                <FieldRow label="Label">
                  {listing.official ? <Pill tone="settled">Official</Pill> : <Pill tone="neutral">Community</Pill>}
                </FieldRow>
                <FieldRow label="Key">
                  <code className="text-[12.5px]">{listing.key}</code>
                </FieldRow>
                <FieldRow label="Workspaces get">{listing.published ?? 'Not published'}</FieldRow>
                <FieldRow label="Sign-in">{SIGN_IN[listing.signIn] ?? listing.signIn}</FieldRow>
                {picked !== undefined ? (
                  <FieldRow label="Digest">
                    <code className="text-xs text-ink-muted">{`${picked.digest.slice(0, 13)}…${picked.digest.slice(-3)}`}</code>
                  </FieldRow>
                ) : null}
              </DetailSection>
            ) : null}
          </>
        }
      >
        <RecordTabs<PTab>
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'definition', label: 'Definition' },
            { key: 'test', label: 'Test' },
            ...(isNew ? [] : [{ key: 'versions' as const, label: 'Versions' }]),
            ...(draftDef.auth?.type === 'oauth2' && !isNew ? [{ key: 'app' as const, label: 'Sign-in app' }] : []),
          ]}
        />
        {tab === 'definition' ? (
          <Block
            title="Definition"
            end={
              official ? (
                <span className="flex gap-2">
                  <Button
                    variant="outline"
                    className="h-8 rounded-lg px-3"
                    onClick={() => {
                      setDialog('import');
                    }}
                  >
                    <FileUp aria-hidden />
                    Import API description
                  </Button>
                  <Button
                    variant="outline"
                    className="h-8 rounded-lg px-3"
                    onClick={() => {
                      fileInput.current?.click();
                    }}
                  >
                    <Upload aria-hidden />
                    Open connector file
                  </Button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".json,.ewconn,application/json"
                    aria-label="Connector file"
                    className="hidden"
                    onChange={(e) => {
                      openFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </span>
              ) : undefined
            }
          >
            {!official ? (
              <Callout icon={KeyRound} title={`Published by ${listing?.publisher ?? ''}`}>
                Only its publisher changes it, by uploading a new version. Test the version waiting here, then approve or reject it.
              </Callout>
            ) : null}
            {fileError !== undefined ? <ErrorNote error={fileError} /> : null}
            <Textarea
              aria-label="Connector definition"
              spellCheck={false}
              readOnly={!official}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
              }}
              className="field-sizing-fixed h-[min(560px,60vh)] resize-y font-mono text-[12.5px] leading-relaxed"
            />
            <Panel>
              {parsed.error !== undefined ? (
                <p className="px-3 py-2 text-refused">Not JSON yet: {parsed.error}</p>
              ) : issues === undefined ? (
                <p className="px-3 py-2 text-ink-muted">Checking…</p>
              ) : issues.length === 0 ? (
                <p className="flex items-center gap-2 px-3 py-2 text-ink">
                  <Check aria-hidden className="size-4 text-settled" />
                  Checks: {String(draftDef.actions?.length ?? 0)} actions, {String(draftDef.triggers?.length ?? 0)} triggers
                  {dirty && picked !== undefined ? '. Not saved yet.' : '.'}
                </p>
              ) : (
                issues.map((i) => (
                  <p key={`${i.path}:${i.message}`} className="px-3 py-2">
                    <code className="text-xs text-ink-muted">{i.path}</code> <span className="text-refused">{i.message}</span>
                  </p>
                ))
              )}
            </Panel>
          </Block>
        ) : null}
        {tab === 'test' ? (
          picked === undefined || dirty ? (
            <Callout icon={Save} title="Save the draft first">
              A test runs on a saved version, so publishing can check that exactly this version passed.
            </Callout>
          ) : (
            <TestPanel version={picked} onDone={done} />
          )
        ) : null}
        {tab === 'versions' ? (
          <DataTable<ConnectorVersion>
            label="Versions"
            rows={versions}
            rowKey={(v) => v.version}
            marked={(v) => v === picked}
            columns={[
              {
                key: 'version',
                label: 'Version',
                cell: (v) => (
                  <button
                    type="button"
                    className="ew-figures font-semibold text-ink hover:underline"
                    onClick={() => {
                      setParams({ v: v.version });
                      setTab('definition');
                    }}
                  >
                    {v.version}
                  </button>
                ),
              },
              {
                key: 'status',
                label: 'Status',
                cell: (v) => <Pill tone={CONNECTOR_STATUS[v.status].tone}>{CONNECTOR_STATUS[v.status].label}</Pill>,
              },
              { key: 'test', label: 'Test', cell: testPill },
              { key: 'reason', label: 'Note', cell: (v) => <span className="text-neutral-ink">{v.reason ?? ''}</span> },
              { key: 'when', label: 'Changed', cell: (v) => <span className="text-ink-muted">{when(v.updatedAt)}</span> },
            ]}
          />
        ) : null}
        {tab === 'app' && listing !== undefined ? (
          <Block title="Sign-in app">
            <p className="max-w-[70ch] text-sm text-neutral-ink">
              People sign in to {listing.name} through EpochWeave&apos;s own app at the service. Make the app there, set its redirect
              address to the workspace app&apos;s address followed by <code>/oauth/callback</code>, then enter its client id and secret
              here. The secret is sealed and never shown again.
            </p>
            <Panel>
              <div className="flex flex-wrap items-center gap-3 px-3 py-3">
                <div className="min-w-0 flex-1">
                  {listing.oauthApp !== null ? (
                    <>
                      <p className="font-medium text-ink">
                        Client id <code className="text-[12.5px]">{listing.oauthApp.clientId}</code>
                      </p>
                      <p className="text-xs text-ink-muted">Changed {when(listing.oauthApp.updatedAt)}</p>
                    </>
                  ) : (
                    <p className="text-ink-muted">No app yet: workspaces can only connect with their own.</p>
                  )}
                </div>
                <Button
                  className="h-8 rounded-lg px-3"
                  onClick={() => {
                    setDialog('app');
                  }}
                >
                  <KeyRound aria-hidden />
                  {listing.oauthApp !== null ? 'Replace' : 'Set the app'}
                </Button>
                {listing.oauthApp !== null ? (
                  <Button
                    variant="outline"
                    className="h-8 rounded-lg px-3 text-refused hover:text-refused"
                    onClick={() => {
                      setDialog('removeApp');
                    }}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
            </Panel>
          </Block>
        ) : null}
      </RecordBody>

      <ImportDialog
        open={dialog === 'import'}
        onOpenChange={(o) => {
          setDialog(o ? 'import' : undefined);
        }}
        onImported={(d) => {
          setText(pretty(d));
          setDialog(undefined);
          setTab('definition');
        }}
      />
      <ConfirmDialog
        open={dialog === 'save'}
        onOpenChange={(o) => {
          setDialog(o ? 'save' : undefined);
        }}
        title={`Save ${draftDef.name ?? 'this connector'} ${draftDef.version ?? ''} as a draft?`}
        description="Drafts are only seen here. Saving again with the same version replaces the draft and clears its test."
        confirm="Save draft"
        confirmIcon={Save}
        onConfirm={({ reason }) =>
          api.saveConnectorDraft(parsed.value, reason).then(async (v) => {
            await qc.invalidateQueries({ queryKey: ['connector', v.key] });
            await done();
            setLoadedFrom(undefined);
            void navigate(`/connectors/${v.key}?v=${v.version}`, { replace: isNew });
          })
        }
      />
      {picked !== undefined ? (
        <>
          <ConfirmDialog
            open={dialog === 'publish' || dialog === 'approve'}
            onOpenChange={(o) => {
              if (!o) setDialog(undefined);
            }}
            title={`${dialog === 'approve' ? 'Approve' : 'Publish'} ${name} ${picked.version}?`}
            description="The registry signs it and every workspace can connect it. Connections on an older version stay there until their admins update."
            confirm={dialog === 'approve' ? 'Approve' : 'Publish'}
            confirmIcon={dialog === 'approve' ? Check : Upload}
            onConfirm={({ reason }) =>
              api.connectorStep(picked.key, picked.version, dialog === 'approve' ? 'approve' : 'publish', reason).then(done)
            }
          />
          <ConfirmDialog
            open={dialog === 'reject'}
            onOpenChange={(o) => {
              setDialog(o ? 'reject' : undefined);
            }}
            title={`Reject ${name} ${picked.version}?`}
            description="The publisher sees your reason, so say what to fix."
            confirm="Reject"
            confirmIcon={X}
            reasonHint="shown to the publisher"
            destructive
            onConfirm={({ reason }) => api.connectorStep(picked.key, picked.version, 'reject', reason).then(done)}
          />
          <ConfirmDialog
            open={dialog === 'pull'}
            onOpenChange={(o) => {
              setDialog(o ? 'pull' : undefined);
            }}
            title={`Pull ${name} ${picked.version}?`}
            description="Nobody new can connect this version. Connections already on it keep working."
            confirm="Pull version"
            confirmIcon={Pause}
            code
            destructive
            onConfirm={({ reason, code }) => api.connectorStep(picked.key, picked.version, 'pull', reason, code).then(done)}
          />
          <ConfirmDialog
            open={dialog === 'delete'}
            onOpenChange={(o) => {
              setDialog(o ? 'delete' : undefined);
            }}
            title={`Delete the draft ${name} ${picked.version}?`}
            confirm="Delete draft"
            confirmIcon={Trash2}
            destructive
            onConfirm={({ reason }) =>
              api.deleteConnectorDraft(picked.key, picked.version, reason).then(async () => {
                await done();
                setLoadedFrom(undefined);
                setParams({});
                if (versions.length <= 1) void navigate('/connectors');
              })
            }
          />
        </>
      ) : null}
      {listing !== undefined ? (
        <>
          <ConfirmDialog
            open={dialog === 'feature'}
            onOpenChange={(o) => {
              setDialog(o ? 'feature' : undefined);
            }}
            title={listing.featured ? `Stop featuring ${name}?` : `Feature ${name} in the catalog?`}
            description={
              listing.featured ? 'It goes back among the others, by name.' : 'Featured connectors are shown first to workspaces.'
            }
            confirm={listing.featured ? 'Stop featuring' : 'Feature'}
            confirmIcon={listing.featured ? StarOff : Star}
            onConfirm={({ reason }) => api.featureConnector(listing.key, !listing.featured, reason).then(done)}
          />
          <OauthAppDialog
            open={dialog === 'app'}
            replacing={listing.oauthApp !== null}
            name={name}
            onOpenChange={(o) => {
              setDialog(o ? 'app' : undefined);
            }}
            onSave={(clientId, secret, reason) => api.setOauthApp(listing.key, clientId, secret, reason).then(done)}
          />
          <ConfirmDialog
            open={dialog === 'removeApp'}
            onOpenChange={(o) => {
              setDialog(o ? 'removeApp' : undefined);
            }}
            title={`Remove the sign-in app for ${name}?`}
            description="New sign-ins need the workspace's own app. People already signed in keep working until their sign-in runs out."
            confirm="Remove"
            destructive
            onConfirm={({ reason }) => api.removeOauthApp(listing.key, reason).then(done)}
          />
        </>
      ) : null}
    </div>
  );
}

/** Try the saved version against the service. What is typed here is used once and never kept. */
function TestPanel({ version: v, onDone }: { version: ConnectorVersion; onDone: () => Promise<void> }): ReactElement {
  const api = useApi();
  const d = v.definition;
  const [values, setValues] = useState<Record<string, string>>({});
  const [environment, setEnvironment] = useState(d.environments?.[0]?.key ?? '');
  const [token, setToken] = useState('');
  const [run, setRun] = useState('__test');
  const [input, setInput] = useState('{}');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TrialResult | undefined>(undefined);
  const [error, setError] = useState<unknown>(undefined);
  const fields = d.fields ?? [];
  const envs = d.environments ?? [];
  const parsedInput = parse(input);
  const go = () => {
    setBusy(true);
    setError(undefined);
    const plain = Object.fromEntries(fields.filter((f) => f.type !== 'secret' && values[f.key]).map((f) => [f.key, values[f.key] ?? '']));
    const secrets = Object.fromEntries(fields.filter((f) => f.type === 'secret' && values[f.key]).map((f) => [f.key, values[f.key] ?? '']));
    api
      .testConnector(
        v.key,
        v.version,
        {
          ...(environment !== '' ? { environment } : {}),
          fields: plain,
          secrets,
          ...(token !== '' ? { accessToken: token } : {}),
        },
        run === '__test' ? { kind: 'test' } : { kind: 'action', action: run, input: (parsedInput.value ?? {}) as Record<string, unknown> },
      )
      .then(
        async (r) => {
          setResult(r);
          await onDone();
        },
        (e: unknown) => {
          setError(e);
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <>
      <Callout icon={KeyRound} title="Used for this test only">
        Keys and passwords you type here go to the service once and are not kept. Publishing needs a passing test of this exact version.
      </Callout>
      <div className="grid min-w-0 gap-[18px] xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Block title="Settings">
          <div className="flex flex-col gap-3">
            {envs.length > 0 ? (
              <FormField label="Environment">
                {(p) => (
                  <OptionSelect
                    {...p}
                    value={environment}
                    onValueChange={setEnvironment}
                    options={envs.map((e) => ({ value: e.key, label: e.name }))}
                  />
                )}
              </FormField>
            ) : null}
            {fields.map((f) => (
              <FormField key={f.key} label={f.label} required={f.required === true} hint={f.description}>
                {(p) => (
                  <Input
                    {...p}
                    type={f.type === 'secret' ? 'password' : 'text'}
                    autoComplete="off"
                    placeholder={f.placeholder}
                    value={values[f.key] ?? ''}
                    onChange={(e) => {
                      setValues({ ...values, [f.key]: e.target.value });
                    }}
                  />
                )}
              </FormField>
            ))}
            {d.auth.type === 'oauth2' ? (
              <FormField label="Access token" hint="One you got from the service's developer console, for testing">
                {(p) => (
                  <Input
                    {...p}
                    type="password"
                    autoComplete="off"
                    value={token}
                    onChange={(e) => {
                      setToken(e.target.value);
                    }}
                  />
                )}
              </FormField>
            ) : null}
            <FormField label="Run">
              {(p) => (
                <OptionSelect
                  {...p}
                  value={run}
                  onValueChange={setRun}
                  options={[
                    ...(d.test !== undefined ? [{ value: '__test', label: 'The test request' }] : []),
                    ...(d.actions ?? []).map((a) => ({ value: a.key, label: a.name })),
                  ]}
                />
              )}
            </FormField>
            {run !== '__test' ? (
              <FormField label="Input" hint="JSON" error={parsedInput.error}>
                {(p) => (
                  <Textarea
                    {...p}
                    spellCheck={false}
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                    }}
                    className="min-h-[96px] font-mono text-[12.5px]"
                  />
                )}
              </FormField>
            ) : null}
            <div>
              <Button className="h-9 rounded-lg px-4" disabled={busy || parsedInput.value === undefined} onClick={go}>
                <Play aria-hidden />
                {busy ? 'Running…' : 'Run'}
              </Button>
            </div>
          </div>
        </Block>
        <Block title="Result">
          {error !== undefined ? <ErrorNote error={error} /> : null}
          {result === undefined ? (
            <p className="text-sm text-ink-muted">
              {v.test !== null
                ? `Last test ${v.test.ok ? 'passed' : 'failed'} (${v.test.by}, ${when(v.test.at)}): ${v.test.detail}`
                : 'Not tested yet.'}
            </p>
          ) : (
            <Panel>
              <p className={cn('flex items-center gap-2 px-3 py-2 font-medium', result.ok ? 'text-ink' : 'text-refused')}>
                {result.ok ? <Check aria-hidden className="size-4 text-settled" /> : <X aria-hidden className="size-4" />}
                {result.detail}
              </p>
              {result.data !== undefined ? (
                <pre className="max-h-[360px] overflow-auto px-3 py-2 font-mono text-xs text-neutral-ink">{pretty(result.data)}</pre>
              ) : null}
            </Panel>
          )}
        </Block>
      </div>
    </>
  );
}

/** Turn an OpenAPI or Swagger description (text or address) into a definition in the editor. */
function ImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onImported: (d: ConnectorDefinition) => void;
}): ReactElement {
  const api = useApi();
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const go = () => {
    setBusy(true);
    setError(undefined);
    api
      .importApi(text.trim() !== '' ? { text } : { url: url.trim() })
      .then(
        (r) => {
          setText('');
          setUrl('');
          onImported(r.definition);
        },
        (e: unknown) => {
          setError(e);
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <SimpleDialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title="Import an API description"
      description="An OpenAPI 3 or Swagger 2 description becomes a draft: every operation an action. Check the sign-in and the test request before saving."
      actions={
        <>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button disabled={busy || (text.trim() === '' && !/^https?:\/\//.test(url.trim()))} onClick={go}>
            <FileUp aria-hidden />
            {busy ? 'Importing…' : 'Import'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 px-5 py-4">
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <FormField label="Address of the description">
          {(p) => (
            <Input
              {...p}
              placeholder="https://api.example.com/openapi.json"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="Or paste it" hint="JSON or YAML">
          {(p) => (
            <Textarea
              {...p}
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
              }}
              className="min-h-[200px] font-mono text-xs"
            />
          )}
        </FormField>
      </div>
    </SimpleDialog>
  );
}

/** Set or replace the platform's own OAuth app at the service. */
function OauthAppDialog({
  open,
  onOpenChange,
  replacing,
  name,
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  replacing: boolean;
  name: string;
  onSave: (clientId: string, secret: string | undefined, reason: string) => Promise<unknown>;
}): ReactElement {
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setClientId('');
          setSecret('');
        }
        onOpenChange(o);
      }}
      title={replacing ? `Replace the sign-in app for ${name}?` : `Set the sign-in app for ${name}`}
      description={replacing ? 'Leave the secret empty to keep the one you set before.' : undefined}
      confirm="Save app"
      confirmIcon={KeyRound}
      ready={clientId.trim() !== '' && (replacing || secret !== '')}
      onConfirm={({ reason }) => onSave(clientId.trim(), secret === '' ? undefined : secret, reason)}
    >
      <FormField label="Client id">
        {(p) => (
          <Input
            {...p}
            autoComplete="off"
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value);
            }}
          />
        )}
      </FormField>
      <FormField label="Client secret">
        {(p) => (
          <Input
            {...p}
            type="password"
            autoComplete="off"
            value={secret}
            onChange={(e) => {
              setSecret(e.target.value);
            }}
          />
        )}
      </FormField>
    </ConfirmDialog>
  );
}
