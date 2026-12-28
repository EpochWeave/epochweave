import { Button, FormField, Input, TextSkeleton } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, BadgeX, KeyRound, Pause, Play, Plus } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { Publisher, Version } from '../api';
import {
  Activity,
  ActionBar,
  Block,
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
  Tiles,
  VERBS,
  when,
  type Action,
} from '../kit';
import { useApi, useMe } from '../session';
import { VERSION } from './modules';

function label(p: Publisher): ReactElement {
  if (p.suspended) return <Pill tone="refused">Suspended</Pill>;
  if (p.verified) return <Pill tone="settled">Verified</Pill>;
  return <Pill tone="neutral">Community</Pill>;
}

/** Publishers: invited by staff, verified by two reviewers. */
export function Publishers(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const list = useQuery({ queryKey: ['publishers'], queryFn: () => api.publishers() });
  const [inviting, setInviting] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const rows = list.data ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListHeader
        title="Publishers"
        actions={
          <Button
            className="h-9 rounded-[9px] pl-3 pr-3.5 font-semibold"
            onClick={() => {
              setInviting(true);
            }}
          >
            <Plus aria-hidden />
            Invite a publisher
          </Button>
        }
      />
      {list.error ? (
        <div className="px-6">
          <ErrorNote error={list.error} />
        </div>
      ) : null}
      <div className="pt-2.5">
        <DataTable<Publisher>
          label="Publishers"
          minWidth={760}
          rows={rows}
          loading={list.isLoading}
          rowKey={(p) => p.id}
          columns={[
            {
              key: 'name',
              label: 'Publisher',
              cell: (p) => (
                <Link to={`/publishers/${p.id}`} className="font-semibold text-ink hover:underline">
                  {p.name}
                </Link>
              ),
            },
            {
              key: 'people',
              label: 'Members',
              cell: (p) => (p.members[0] ? <Person name={p.members[0].name} sub={p.members[0].email} /> : 'None'),
            },
            { key: 'keys', label: 'Active keys', numeric: true, cell: (p) => p.keys.filter((k) => !k.revoked).length },
            {
              key: 'vouched',
              label: 'Vouched for',
              cell: (p) => <span className="text-neutral-ink">{p.verified ? 'Two reviewers' : `${String(p.endorsements)} of 2`}</span>,
            },
            { key: 'label', label: 'Label', cell: label },
          ]}
        />
      </div>
      {!list.isLoading && rows.length === 0 ? <p className="px-6 py-4 text-sm text-ink-muted">No publishers yet.</p> : null}
      <ListFooter
        left={list.isLoading ? <TextSkeleton className="w-20" /> : `${String(rows.length)} publishers`}
        right="Publishing is by invitation."
      />
      <ConfirmDialog
        open={inviting}
        onOpenChange={setInviting}
        title="Invite a publisher"
        description="Its first member must already have an EpochWeave account. They add a signing key and get a publishing token in their app."
        confirm="Invite"
        confirmIcon={Plus}
        onConfirm={({ reason }) => api.invitePublisher(name, email, reason).then((r) => navigate(`/publishers/${r.publisher.id}`))}
      >
        <FormField label="Publisher name">
          {(p) => (
            <Input
              {...p}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="First member's email">
          {(p) => (
            <Input
              {...p}
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
              }}
            />
          )}
        </FormField>
      </ConfirmDialog>
    </div>
  );
}

type Dialog = { kind: 'endorse' | 'unverify' | 'suspend' | 'restore' } | { kind: 'revoke'; keyId: string };
type Tab = 'versions' | 'keys' | 'log';

/** A publisher, laid out like a record page. */
export function PublisherPage(): ReactElement {
  const { id = '' } = useParams();
  const api = useApi();
  const me = useMe();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['publisher', id], queryFn: () => api.publisher(id) });
  const [dialog, setDialog] = useState<Dialog | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('versions');
  const done = () => qc.invalidateQueries({ queryKey: ['publisher', id] });
  if (data.isLoading) return <RecordLoading crumb="Publishers" />;
  if (data.error || !data.data)
    return (
      <div className="p-6">
        <ErrorNote error={data.error} />
      </div>
    );
  const { publisher: p, versions, activity } = data.data;
  const vouched = activity.some((e) => e.action === 'publisher.endorse' && e.staffId === me.data?.staff.id);
  const close = (o: boolean) => {
    if (!o) setDialog(undefined);
  };
  const actions: Action[] = [];
  if (p.verified)
    actions.push({
      label: 'Take verification away',
      icon: BadgeX,
      onSelect: () => {
        setDialog({ kind: 'unverify' });
      },
    });
  else if (!vouched)
    actions.push({
      label: 'Vouch for them',
      icon: BadgeCheck,
      tone: 'primary',
      onSelect: () => {
        setDialog({ kind: 'endorse' });
      },
    });
  actions.push(
    p.suspended
      ? {
          label: 'Restore',
          icon: Play,
          onSelect: () => {
            setDialog({ kind: 'restore' });
          },
        }
      : {
          label: 'Suspend',
          icon: Pause,
          tone: 'danger',
          onSelect: () => {
            setDialog({ kind: 'suspend' });
          },
        },
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RecordHeader
        crumbs={[{ label: 'Publishers', to: '/publishers' }, { label: p.name }]}
        title={p.name}
        status={label(p)}
        actions={<ActionBar actions={actions} />}
      />
      <RecordBody
        aside={
          <>
            {p.suspended ? (
              <p role="status" className="mx-2.5 rounded-lg bg-refused-soft px-2.5 py-2 text-xs text-refused">
                <span className="font-semibold">Suspended {when(p.suspended.at)}.</span> {p.suspended.reason}
              </p>
            ) : null}
            <DetailSection title="Publisher">
              <FieldRow label="Label">{label(p)}</FieldRow>
              <FieldRow label="Vouched for">{p.verified ? 'By two reviewers' : `${String(p.endorsements)} of 2 reviewers`}</FieldRow>
              <FieldRow label="Versions">{versions.length}</FieldRow>
            </DetailSection>
            <DetailSection title="Members">
              {p.members.map((m) => (
                <FieldRow key={m.id} label={m.name}>
                  <span className="truncate text-ink-muted">{m.email}</span>
                </FieldRow>
              ))}
            </DetailSection>
          </>
        }
      >
        <RecordTabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'versions', label: `Versions ${String(versions.length)}` },
            { key: 'keys', label: 'Signing keys' },
            { key: 'log', label: 'Action log' },
          ]}
        />
        {tab === 'versions' ? (
          <>
            <Tiles
              items={[
                { label: 'Approved', value: versions.filter((v) => v.status === 'approved').length },
                { label: 'Waiting', value: versions.filter((v) => v.status === 'waiting').length },
                { label: 'Rejected', value: versions.filter((v) => v.status === 'rejected').length },
                { label: 'Pulled', value: versions.filter((v) => v.status === 'pulled').length },
              ]}
            />
            <Block title="Versions">
              {versions.length === 0 ? (
                <p className="text-sm text-ink-muted">Nothing uploaded yet.</p>
              ) : (
                <Panel>
                  {versions.map((v: Version) => (
                    <Link
                      key={`${v.key}@${v.version}`}
                      to={`/modules/${v.key}/${v.version}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-sunken"
                    >
                      <span className="truncate font-medium text-ink">
                        {v.name} <span className="ew-figures font-normal text-ink-muted">{v.version}</span>
                      </span>
                      <span className="flex items-center gap-3">
                        <span className="text-xs text-ink-muted">{when(v.uploadedAt)}</span>
                        <Pill tone={VERSION[v.status].tone}>{VERSION[v.status].label}</Pill>
                      </span>
                    </Link>
                  ))}
                </Panel>
              )}
            </Block>
          </>
        ) : null}
        {tab === 'keys' ? (
          <Block title="Signing keys">
            {p.keys.length === 0 ? (
              <p className="text-sm text-ink-muted">No keys yet. Members add them in their app.</p>
            ) : (
              <Panel>
                {p.keys.map((k) => (
                  <div key={k.keyId} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <KeyRound aria-hidden className="size-4 text-ink-muted" />
                    <code className="text-[13px]">{k.keyId}</code>
                    <span className="flex-1 text-xs text-ink-muted">added {when(k.addedAt)}</span>
                    {k.revoked ? (
                      <Pill tone="refused">Revoked</Pill>
                    ) : (
                      <Button
                        variant="outline"
                        className="h-8 rounded-lg px-3 font-medium text-refused hover:text-refused"
                        onClick={() => {
                          setDialog({ kind: 'revoke', keyId: k.keyId });
                        }}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                ))}
              </Panel>
            )}
          </Block>
        ) : null}
        {tab === 'log' ? (
          <Block title="What staff did">
            <Activity
              items={activity.map((e) => ({
                key: String(e.seq),
                who: e.staffName ?? 'EpochWeave',
                staff: true,
                text: (
                  <>
                    <b className="font-semibold">{e.staffName ?? 'EpochWeave'}</b> {VERBS[e.action] ?? e.action} {p.name}
                  </>
                ),
                detail: e.reason,
                when: when(e.at),
              }))}
            />
          </Block>
        ) : null}
      </RecordBody>
      <ConfirmDialog
        open={dialog?.kind === 'endorse'}
        onOpenChange={close}
        title={`Vouch for ${p.name}?`}
        description="A second, different reviewer has to vouch too before it shows as verified."
        confirm="Vouch"
        confirmIcon={BadgeCheck}
        onConfirm={({ reason }) => api.publisherAction(p.id, 'endorse', reason).then(done)}
      />
      <ConfirmDialog
        open={dialog?.kind === 'unverify'}
        onOpenChange={close}
        title={`Take verification away from ${p.name}?`}
        description="Its modules show as community. Two reviewers have to vouch again to verify it."
        confirm="Take it away"
        confirmIcon={BadgeX}
        destructive
        onConfirm={({ reason }) => api.publisherAction(p.id, 'unverify', reason).then(done)}
      />
      <ConfirmDialog
        open={dialog?.kind === 'suspend'}
        onOpenChange={close}
        title={`Suspend ${p.name}?`}
        description="It cannot upload. Its approved versions stay installed and listed until you pull them."
        confirm="Suspend"
        confirmIcon={Pause}
        code
        destructive
        onConfirm={({ reason, code }) => api.publisherAction(p.id, 'suspend', reason, code).then(done)}
      />
      <ConfirmDialog
        open={dialog?.kind === 'restore'}
        onOpenChange={close}
        title={`Restore ${p.name}?`}
        description="It can upload again."
        confirm="Restore"
        confirmIcon={Play}
        onConfirm={({ reason }) => api.publisherAction(p.id, 'restore', reason).then(done)}
      />
      <ConfirmDialog
        open={dialog?.kind === 'revoke'}
        onOpenChange={close}
        title="Revoke this key?"
        description="Packages signed with it are refused from now on. Versions already approved are unaffected."
        confirm="Revoke key"
        confirmIcon={KeyRound}
        code
        destructive
        onConfirm={({ reason, code }) =>
          dialog?.kind === 'revoke' ? api.revokeKey(p.id, dialog.keyId, reason, code).then(done) : Promise.resolve()
        }
      />
    </div>
  );
}
