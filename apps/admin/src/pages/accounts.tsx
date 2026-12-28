import { TextSkeleton } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, LogOut, Mail, Unlock } from 'lucide-react';
import { useDeferredValue, useState, type ReactElement } from 'react';
import { Link, useParams } from 'react-router';
import type { Account } from '../api';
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
  Toolbar,
  VERBS,
  when,
  type Action,
  type Tone,
} from '../kit';
import { useApi, useCan } from '../session';

function status(a: Account): { label: string; tone: Tone } {
  if (a.locked) return { label: 'Locked', tone: 'refused' };
  if (a.pausedUntil !== null) return { label: 'Sign-in paused', tone: 'attention' };
  return { label: 'Active', tone: 'settled' };
}

/** Customer accounts (ADR 0034): find a person by email or name. */
export function Accounts(): ReactElement {
  const api = useApi();
  const [search, setSearch] = useState('');
  const q = useDeferredValue(search.trim());
  const list = useQuery({ queryKey: ['accounts', q], queryFn: () => api.accounts(q) });
  const rows = list.data ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListHeader title="Customer accounts" />
      <Toolbar search={search} onSearch={setSearch} placeholder="Email, name or id" />
      {list.error ? (
        <div className="px-6">
          <ErrorNote error={list.error} />
        </div>
      ) : null}
      <DataTable<Account>
        label="Customer accounts"
        minWidth={760}
        rows={rows}
        loading={list.isLoading}
        rowKey={(a) => a.id}
        columns={[
          {
            key: 'person',
            label: 'Person',
            cell: (a) => (
              <Link to={`/accounts/${a.id}`} className="hover:underline">
                <Person name={a.name} sub={a.email} />
              </Link>
            ),
          },
          { key: 'workspaces', label: 'Workspaces', numeric: true, cell: (a) => a.workspaces },
          { key: 'mfa', label: 'Two-factor', cell: (a) => (a.mfa ? 'On' : <span className="text-ink-muted">Off</span>) },
          {
            key: 'seen',
            label: 'Last seen',
            cell: (a) => (a.lastSeenAt ? when(a.lastSeenAt) : <span className="text-ink-muted">Never</span>),
          },
          {
            key: 'status',
            label: 'Status',
            cell: (a) => {
              const s = status(a);
              return <Pill tone={s.tone}>{s.label}</Pill>;
            },
          },
        ]}
      />
      {!list.isLoading && rows.length === 0 ? <p className="px-6 py-4 text-sm text-ink-muted">No account matches.</p> : null}
      <ListFooter
        left={list.isLoading ? <TextSkeleton className="w-20" /> : `${String(rows.length)} accounts`}
        right="The newest 100 that match."
      />
    </div>
  );
}

type Dialog = 'end-sessions' | 'send-reset' | 'reset-two-factor' | 'lock' | 'unlock';
type Tab = 'workspaces' | 'log';

/** One customer account, laid out like a record page. Staff help its owner back in; they never see secrets. */
export function AccountPage(): ReactElement {
  const { id = '' } = useParams();
  const api = useApi();
  const can = useCan();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['account', id], queryFn: () => api.account(id) });
  const [dialog, setDialog] = useState<Dialog | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('workspaces');
  if (data.isLoading) return <RecordLoading crumb="Customer accounts" />;
  if (data.error || !data.data)
    return (
      <div className="p-6">
        <ErrorNote error={data.error} />
      </div>
    );
  const { account: a, memberships, activeSessions, providers, activity } = data.data;
  const done = (d: unknown) => {
    qc.setQueryData(['account', id], d);
    void qc.invalidateQueries({ queryKey: ['accounts'] });
  };
  const close = (o: boolean) => {
    if (!o) setDialog(undefined);
  };
  const open = (d: Dialog) => () => {
    setDialog(d);
  };
  const actions: Action[] = [];
  const more: Action[] = [];
  if (can('accounts.manage')) {
    if (!a.locked && a.hasPassword) actions.push({ label: 'Send reset link', icon: Mail, tone: 'primary', onSelect: open('send-reset') });
    actions.push({ label: 'Sign out everywhere', icon: LogOut, onSelect: open('end-sessions') });
    if (a.mfa) more.push({ label: 'Reset two-factor', icon: KeyRound, onSelect: open('reset-two-factor') });
  }
  if (can('accounts.lock'))
    (a.locked ? actions : more).push(
      a.locked
        ? { label: 'Unlock', icon: Unlock, onSelect: open('unlock') }
        : { label: 'Lock account', icon: Lock, tone: 'danger', onSelect: open('lock') },
    );
  const s = status(a);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RecordHeader
        crumbs={[{ label: 'Customer accounts', to: '/accounts' }, { label: a.name }]}
        title={a.name}
        status={<Pill tone={s.tone}>{s.label}</Pill>}
        actions={<ActionBar actions={actions} more={more} />}
      />
      <RecordBody
        aside={
          <>
            {a.pausedUntil !== null ? (
              <p role="status" className="mx-2.5 rounded-lg bg-attention-soft px-2.5 py-2 text-xs text-ink">
                <span className="font-semibold">Password sign-in paused until {when(a.pausedUntil)}</span> after repeated wrong passwords. A
                reset link lifts it.
              </p>
            ) : null}
            <DetailSection title="Account">
              <FieldRow label="Email">
                <span className="truncate">{a.email}</span>
              </FieldRow>
              <FieldRow label="Since">{when(a.createdAt)}</FieldRow>
              <FieldRow label="Last seen">{a.lastSeenAt ? when(a.lastSeenAt) : 'Never'}</FieldRow>
            </DetailSection>
            <DetailSection title="Sign-in">
              <FieldRow label="Password">{a.hasPassword ? 'Set' : 'None (single sign-on only)'}</FieldRow>
              <FieldRow label="Two-factor">{a.mfa ? 'On' : 'Off'}</FieldRow>
              <FieldRow label="Sign-on">{providers.length > 0 ? providers.join(', ') : 'None'}</FieldRow>
              <FieldRow label="Sessions">{activeSessions === 1 ? '1 open' : `${String(activeSessions)} open`}</FieldRow>
            </DetailSection>
          </>
        }
      >
        <RecordTabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'workspaces', label: `Workspaces ${String(memberships.length)}` },
            { key: 'log', label: 'Action log' },
          ]}
        />
        {tab === 'workspaces' ? (
          <Block title="Workspaces">
            {memberships.length === 0 ? (
              <p className="text-sm text-ink-muted">Not a member of any workspace.</p>
            ) : (
              <Panel>
                {memberships.map((m) => (
                  <Link
                    key={m.tenantId}
                    to={`/clients/${m.tenantId}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-sunken"
                  >
                    <span className="truncate font-medium text-ink">{m.name}</span>
                    <span className="text-xs text-ink-muted capitalize">{m.role}</span>
                  </Link>
                ))}
              </Panel>
            )}
          </Block>
        ) : (
          <Block title="What staff did">
            <Activity
              items={activity.map((e) => ({
                key: String(e.seq),
                who: e.staffName ?? 'EpochWeave',
                staff: true,
                text: (
                  <>
                    <b className="font-semibold">{e.staffName ?? 'EpochWeave'}</b> {VERBS[e.action] ?? e.action} {a.name}
                  </>
                ),
                detail: e.reason,
                when: when(e.at),
              }))}
              empty="Nothing yet."
            />
          </Block>
        )}
      </RecordBody>
      <ConfirmDialog
        open={dialog === 'send-reset'}
        onOpenChange={close}
        title={`Email ${a.name} a reset link?`}
        description={`It goes to ${a.email} and works for an hour. You never see the link.`}
        confirm="Send link"
        confirmIcon={Mail}
        onConfirm={({ reason }) => api.accountAction(a.id, 'send-reset', reason).then(done)}
      />
      <ConfirmDialog
        open={dialog === 'end-sessions'}
        onOpenChange={close}
        title={`Sign ${a.name} out everywhere?`}
        description="Every browser and device has to sign in again. Agents they made keep working."
        confirm="Sign out everywhere"
        confirmIcon={LogOut}
        onConfirm={({ reason }) => api.accountAction(a.id, 'end-sessions', reason).then(done)}
      />
      <ConfirmDialog
        open={dialog === 'reset-two-factor'}
        onOpenChange={close}
        title={`Reset two-factor for ${a.name}?`}
        description="Only after you have confirmed who they are. Two-factor turns off and their sessions end; they sign in with their password and set it up again."
        confirm="Reset two-factor"
        confirmIcon={KeyRound}
        code
        destructive
        onConfirm={({ reason, code }) => api.accountAction(a.id, 'reset-two-factor', reason, code).then(done)}
      />
      <ConfirmDialog
        open={dialog === 'lock'}
        onOpenChange={close}
        title={`Lock ${a.name}’s account?`}
        description="No sign-in of any kind until unlocked, and every session ends. Their workspaces keep working for others."
        confirm="Lock account"
        confirmIcon={Lock}
        code
        destructive
        onConfirm={({ reason, code }) => api.accountAction(a.id, 'lock', reason, code).then(done)}
      />
      <ConfirmDialog
        open={dialog === 'unlock'}
        onOpenChange={close}
        title={`Unlock ${a.name}’s account?`}
        description="They can sign in again, and any pause from wrong passwords is lifted."
        confirm="Unlock"
        confirmIcon={Unlock}
        onConfirm={({ reason }) => api.accountAction(a.id, 'unlock', reason).then(done)}
      />
    </div>
  );
}
