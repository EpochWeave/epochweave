import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  Input,
  OptionSelect,
  formatDate,
  formatDateTime,
  TextSkeleton,
  Loading,
  BoxSkeleton,
  times,
} from '@ew/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BotOff, Copy, Crown, Download, Eye, LifeBuoy, Lock, Pause, Play, Plug, Sparkles, StickyNote, Unplug } from 'lucide-react';
import { useDeferredValue, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import { Link, useParams } from 'react-router';
import { csvLine } from '@ew/shared/contracts';
import type { Client, Grant, LogEntry, Note, Run, Setup } from '../api';
import {
  Activity,
  ActionBar,
  Block,
  ConfirmDialog,
  DataTable,
  DetailSection,
  ErrorNote,
  FieldRow,
  FilterChip,
  ListFooter,
  ListHeader,
  Panel,
  PanelRowsLoading,
  Person,
  Pill,
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordTabs,
  StepList,
  Tiles,
  Toolbar,
  VERBS,
  ViewTabs,
  addFilterClass,
  moduleName,
  when,
  type ActivityItem,
  type Action,
  type StepItem,
  type Tone,
} from '../kit';
import { useApi, useCan, useMe } from '../session';

export function clientStatus(c: Client): { label: string; tone: Tone } {
  if (c.suspended) return { label: 'Suspended', tone: 'refused' };
  if (c.closing) return { label: 'Being deleted', tone: 'refused' };
  if (c.openAccess > 0) return { label: 'Support has access', tone: 'attention' };
  if (c.sandboxOf !== null) return { label: 'Sandbox', tone: 'neutral' };
  return { label: 'Active', tone: 'settled' };
}

const GRANT: Record<Grant['status'], { label: string; tone: Tone }> = {
  requested: { label: 'Waiting for the owner', tone: 'attention' },
  approved: { label: 'Open', tone: 'settled' },
  declined: { label: 'Declined', tone: 'refused' },
  ended: { label: 'Ended', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
};

export function GrantPill({ status }: { status: Grant['status'] }): ReactElement {
  return <Pill tone={GRANT[status].tone}>{GRANT[status].label}</Pill>;
}

const hours = (n: number): string => (n === 1 ? '1 hour' : `${String(n)} hours`);

type View = 'all' | 'look' | 'access' | 'suspended' | 'new';

export function download(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Workspaces: facts only, never records. */
export function Clients(): ReactElement {
  const api = useApi();
  const [search, setSearch] = useState('');
  const [view, setView] = useState<View>('all');
  const [mod, setMod] = useState<string | undefined>(undefined);
  const [sort, setSort] = useState<'newest' | 'name'>('newest');
  const q = useDeferredValue(search.trim());
  const list = useQuery({ queryKey: ['clients', q], queryFn: () => api.clients(q) });
  const all = useMemo(() => list.data ?? [], [list.data]);
  const monthAgo = Date.now() - 30 * 86_400_000;
  const views: Record<View, (c: Client) => boolean> = {
    all: () => true,
    look: (c) => c.failedRuns7d > 0,
    access: (c) => c.openAccess > 0,
    suspended: (c) => c.suspended !== null,
    new: (c) => new Date(c.createdAt).getTime() > monthAgo,
  };
  const countOf = (which: (c: Client) => boolean): number | undefined => (list.isLoading ? undefined : all.filter(which).length);
  const modules = [...new Set(all.flatMap((c) => c.modules.map((m) => m.key)))].sort();
  const rows = all
    .filter(views[view])
    .filter((c) => mod === undefined || c.modules.some((m) => m.key === mod))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b.createdAt.localeCompare(a.createdAt)));
  const csv = () => {
    download(
      'clients.csv',
      [
        'workspace,owner,email,members,modules,failed_runs_7d,since,status',
        ...rows.map((c) =>
          csvLine([
            c.name,
            c.ownerName,
            c.ownerEmail,
            c.members,
            c.modules.map((m) => m.key).join(' '),
            c.failedRuns7d,
            c.createdAt.slice(0, 10),
            clientStatus(c).label,
          ]),
        ),
      ].join('\n'),
    );
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListHeader
        title="Clients"
        actions={
          <Button variant="outline" className="h-9 rounded-[9px] px-3 font-medium" onClick={csv}>
            <Download aria-hidden />
            Export
          </Button>
        }
      />
      <ViewTabs<View>
        value={view}
        onChange={setView}
        tabs={[
          { key: 'all', label: 'All', count: countOf(views.all) },
          { key: 'look', label: 'Need a look', count: countOf(views.look) },
          { key: 'access', label: 'Support has access', count: countOf(views.access) },
          { key: 'suspended', label: 'Suspended', count: countOf(views.suspended) },
          { key: 'new', label: 'New this month', count: countOf(views.new) },
        ]}
      />
      <Toolbar
        search={search}
        onSearch={setSearch}
        placeholder="Workspace, owner email or id"
        end={
          <Button
            variant="ghost"
            className="h-[34px] rounded-[9px] px-[11px] font-normal text-ink-muted"
            onClick={() => {
              setSort(sort === 'newest' ? 'name' : 'newest');
            }}
          >
            Sort: {sort === 'newest' ? 'newest' : 'name'}
          </Button>
        }
      >
        {mod !== undefined ? (
          <FilterChip
            onRemove={() => {
              setMod(undefined);
            }}
          >
            Module is {moduleName(mod)}
          </FilterChip>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className={addFilterClass}>
                + Filter
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              {modules.length === 0 ? <DropdownMenuItem disabled>No modules installed yet</DropdownMenuItem> : null}
              {modules.map((m) => (
                <DropdownMenuItem
                  key={m}
                  onSelect={() => {
                    setMod(m);
                  }}
                >
                  Module is {moduleName(m)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </Toolbar>
      {list.error ? (
        <div className="px-6">
          <ErrorNote error={list.error} />
        </div>
      ) : null}
      <DataTable<Client>
        label="Workspaces"
        rows={rows}
        loading={list.isLoading}
        rowKey={(c) => c.id}
        marked={(c) => c.openAccess > 0}
        columns={[
          {
            key: 'name',
            label: 'Workspace',
            cell: (c) => (
              <Link to={`/clients/${c.id}`} className="font-semibold text-ink hover:underline">
                {c.name}
              </Link>
            ),
          },
          {
            key: 'owner',
            label: 'Owner',
            cell: (c) =>
              c.ownerEmail !== null ? (
                <Person name={c.ownerName ?? c.ownerEmail} sub={c.ownerEmail} />
              ) : (
                <span className="text-ink-faint">None</span>
              ),
          },
          { key: 'members', label: 'Members', numeric: true, cell: (c) => c.members },
          {
            key: 'modules',
            label: 'Modules',
            cell: (c) =>
              c.modules.length === 0 ? (
                <span className="text-ink-faint">None</span>
              ) : (
                <span className="text-neutral-ink">{c.modules.map((m) => moduleName(m.key)).join(', ')}</span>
              ),
          },
          {
            key: 'failed',
            label: 'Failed runs, 7 days',
            numeric: true,
            cell: (c) =>
              c.failedRuns7d > 0 ? (
                <span className="font-semibold text-refused">{c.failedRuns7d}</span>
              ) : (
                <span className="text-ink-faint">0</span>
              ),
          },
          { key: 'since', label: 'Since', cell: (c) => <span className="text-ink-muted">{formatDate(c.createdAt.slice(0, 10))}</span> },
          { key: 'status', label: 'Status', cell: (c) => <Pill tone={clientStatus(c).tone}>{clientStatus(c).label}</Pill> },
        ]}
      />
      {!list.isLoading && rows.length === 0 ? <p className="px-6 py-4 text-sm text-ink-muted">No workspace matches.</p> : null}
      <ListFooter
        left={list.isLoading ? <TextSkeleton className="w-28" /> : `${String(rows.length)} of ${String(all.length)} workspaces`}
        right="Facts only. Records stay private to each workspace."
      />
    </div>
  );
}

type Tab = 'overview' | 'inside' | 'notes' | 'log';

interface FeedItem extends ActivityItem {
  readonly at: string;
}

/** One workspace, laid out like a record page: support access and facts on the left, the rest on the right. */
export function ClientPage(): ReactElement {
  const { id = '' } = useParams();
  const api = useApi();
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['client', id], queryFn: () => api.client(id) });
  const [tab, setTab] = useState<Tab>('overview');
  const [dialog, setDialog] = useState<'suspend' | 'restore' | 'access' | 'owners' | 'ai' | 'own' | undefined>(undefined);
  const [opened, setOpened] = useState(false);
  const [newOwner, setNewOwner] = useState('');
  const [demote, setDemote] = useState(false);
  const members = useQuery({ queryKey: ['members', id], queryFn: () => api.members(id), enabled: dialog === 'owners' });
  const switches = useQuery({ queryKey: ['switches'], queryFn: () => api.switches(), enabled: can('platform.switches') });
  const [hoursAsked, setHoursAsked] = useState('24');
  const noteRef = useRef<HTMLInputElement | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['client', id] });
  const mine = data.data?.access.find((g) => g.staffId === me.data?.staff.id && (g.status === 'approved' || g.status === 'requested'));
  const live = mine?.status === 'approved';
  const setup = useQuery({ queryKey: ['setup', id], queryFn: () => api.setup(id), enabled: live && opened });
  const runs = useQuery({ queryKey: ['runs', id], queryFn: () => api.runs(id), enabled: live && opened });
  if (data.isLoading) return <RecordLoading crumb="Clients" />;
  if (data.error || !data.data)
    return (
      <div className="p-6">
        <ErrorNote error={data.error} />
      </div>
    );
  const { client: c, notes, access, activity } = data.data;
  const status = clientStatus(c);
  const current = mine ?? access.find((g) => g.status === 'approved' || g.status === 'requested');
  const open = () => {
    setOpened(true);
    setTab('overview');
  };
  const actions: Action[] = [];
  if (live) actions.push({ label: 'Open setup', icon: Eye, tone: 'primary', onSelect: open });
  else if (mine?.status === 'requested')
    actions.push({ label: 'Waiting for the owner', icon: LifeBuoy, tone: 'primary', disabled: true, onSelect: () => undefined });
  else if (can('support.access'))
    actions.push({
      label: 'Ask for access',
      icon: LifeBuoy,
      tone: 'primary',
      onSelect: () => {
        setDialog('access');
      },
    });
  if (can('clients.notes'))
    actions.push({
      label: 'Add note',
      icon: StickyNote,
      onSelect: () => {
        setTab('notes');
        setTimeout(() => noteRef.current?.focus(), 50);
      },
    });
  if (can('clients.suspend'))
    actions.push(
      c.suspended
        ? {
            label: 'Restore',
            icon: Play,
            onSelect: () => {
              setDialog('restore');
            },
          }
        : {
            label: 'Suspend',
            icon: Pause,
            tone: 'danger',
            onSelect: () => {
              setDialog('suspend');
            },
          },
    );
  const aiOff = switches.data?.find((x) => x.key === 'ai')?.offIn.some((w) => w.tenantId === c.id) === true;
  // Their own connectors: on here when turned on for this workspace, or on for everyone and not
  // turned off here. Changing it sets this workspace's own setting, or clears it to follow the platform.
  const ownSwitch = switches.data?.find((x) => x.key === 'workspaceConnectors');
  const ownForAll = ownSwitch?.enabled === true;
  const ownOn =
    ownSwitch?.onIn.some((w) => w.tenantId === c.id) === true || (ownForAll && !ownSwitch.offIn.some((w) => w.tenantId === c.id));
  const ownNext: boolean | null = ownOn ? (ownForAll ? false : null) : ownForAll ? null : true;
  const more: Action[] = [
    {
      label: 'Copy workspace id',
      icon: Copy,
      onSelect: () => {
        void navigator.clipboard.writeText(c.id);
      },
    },
  ];
  if (can('clients.ownership'))
    more.push({
      label: 'Change owners',
      icon: Crown,
      onSelect: () => {
        setNewOwner('');
        setDemote(false);
        setDialog('owners');
      },
    });
  if (can('platform.switches'))
    more.push({
      label: aiOff ? 'Turn the AI composer back on here' : 'Turn the AI composer off here',
      icon: aiOff ? Sparkles : BotOff,
      onSelect: () => {
        setDialog('ai');
      },
    });
  if (can('platform.switches'))
    more.push({
      label: ownOn ? 'Stop their own connectors' : 'Let them write their own connectors',
      icon: ownOn ? Unplug : Plug,
      onSelect: () => {
        setDialog('own');
      },
    });
  const owner = c.ownerName ?? c.ownerEmail ?? 'The owner';
  const first = owner.split(' ')[0] ?? owner;
  const steps: StepItem[] = !current
    ? [
        { label: 'Not asked', note: 'Nobody from EpochWeave can see inside.', state: 'here' },
        { label: 'Given by the owner', state: 'next' },
        { label: 'Ends', state: 'next' },
      ]
    : [
        { label: `Asked for ${hours(current.hours)}`, note: `${when(current.requestedAt)}, ${current.staffName}`, state: 'done' },
        current.status === 'requested'
          ? { label: 'Waiting for the owner', note: `${owner} sees the request in their settings`, state: 'here' }
          : {
              label: 'Given by the owner',
              note: `${current.decidedAt !== undefined ? when(current.decidedAt) : ''}, ${owner}`,
              state: 'here',
              box: {
                title: `Read-only until ${current.expiresAt !== undefined ? formatDateTime(current.expiresAt) : ''}`,
                lines: [
                  { text: 'Setup and workflow runs', ok: true },
                  { text: 'Records', ok: 'no' },
                  { text: 'Changing anything', ok: 'no' },
                ],
              },
            },
        { label: 'Ends', state: 'next' },
      ];
  const items: FeedItem[] = [
    ...activity.map((e: LogEntry) => {
      const who = e.staffName ?? 'EpochWeave';
      const read = e.action === 'support.read';
      return {
        key: `log-${String(e.seq)}`,
        who,
        staff: true,
        text: (
          <>
            <b className="font-semibold">{who.split(' ')[0]}</b>{' '}
            {read ? 'looked at the setup' : e.action === 'support.request' ? 'asked for support access' : (VERBS[e.action] ?? e.action)}
            {read || e.action.startsWith('support.') ? '' : ` ${c.name}`}
          </>
        ),
        detail: e.reason,
        when: `${when(e.at)}${read ? ', under access' : ''}`,
        at: e.at,
      };
    }),
    ...access
      .filter((g) => g.decidedAt !== undefined && g.status !== 'requested')
      .map((g) => ({
        key: `grant-${g.id}`,
        who: owner,
        text: (
          <>
            <b className="font-semibold">{first}</b> {g.status === 'declined' ? 'declined access' : `gave access for ${hours(g.hours)}`}
          </>
        ),
        when: `${when(g.decidedAt ?? g.requestedAt)}, in their workspace`,
        at: g.decidedAt ?? g.requestedAt,
      })),
    ...notes.map((n: Note) => ({
      key: `note-${n.id}`,
      who: n.staffName,
      staff: true,
      text: (
        <>
          <b className="font-semibold">{n.staffName.split(' ')[0]}</b> added a note
        </>
      ),
      detail: n.body,
      when: when(n.createdAt),
      at: n.createdAt,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RecordHeader
        crumbs={[{ label: 'Clients', to: '/clients' }, { label: c.name }]}
        title={c.name}
        status={<Pill tone={status.tone}>{status.label}</Pill>}
        actions={<ActionBar actions={actions} more={more} />}
      />
      <RecordBody
        aside={
          <>
            {c.suspended ? (
              <p role="status" className="mx-2.5 rounded-lg bg-refused-soft px-2.5 py-2 text-xs text-refused">
                <span className="font-semibold">Suspended {when(c.suspended.at)}.</span> {c.suspended.reason}
              </p>
            ) : null}
            {c.closing ? (
              <p role="status" className="mx-2.5 rounded-lg bg-refused-soft px-2.5 py-2 text-xs text-refused">
                <span className="font-semibold">Being deleted on {formatDate(c.closing.dueAt.slice(0, 10))}.</span> Its owners asked{' '}
                {when(c.closing.requestedAt)}; only they can keep it.
              </p>
            ) : null}
            {aiOff ? (
              <p role="status" className="mx-2.5 rounded-lg bg-sunken px-2.5 py-2 text-xs text-ink">
                The AI composer is off for this workspace.
              </p>
            ) : null}
            <DetailSection title="Support access">
              <StepList label="Support access" steps={steps} />
            </DetailSection>
            <DetailSection title="Workspace">
              <FieldRow label="Owner">{c.ownerEmail !== null ? <Person name={owner} size="sm" /> : 'None'}</FieldRow>
              <FieldRow label="Email">{c.ownerEmail ?? 'None'}</FieldRow>
              <FieldRow label="Since">{formatDate(c.createdAt.slice(0, 10))}</FieldRow>
              <FieldRow label="Currency">{c.currency}</FieldRow>
              <FieldRow label="Time zone">{c.timeZone}</FieldRow>
              <FieldRow label="Sandboxes">{c.sandboxOf !== null ? 'This is a sandbox' : String(c.sandboxes)}</FieldRow>
              <FieldRow label="Workspace id">
                <code className="text-xs text-ink-muted">
                  {c.id.slice(0, 8)}…{c.id.slice(-8)}
                </code>
              </FieldRow>
            </DetailSection>
            <p className="px-2.5 text-xs leading-relaxed text-ink-muted">
              Facts only. What staff see inside is shown to the owner, line by line.
            </p>
          </>
        }
      >
        <RecordTabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'overview', label: 'Overview' },
            { key: 'inside', label: 'Inside the workspace' },
            { key: 'notes', label: notes.length > 0 ? `Notes ${String(notes.length)}` : 'Notes' },
            { key: 'log', label: 'Action log' },
          ]}
        />
        {tab === 'overview' ? (
          <>
            <Tiles
              items={[
                { label: 'Members', value: c.members },
                {
                  label: 'Modules',
                  value: c.modules.length,
                  note: c.modules.length > 0 ? c.modules.map((m) => `${moduleName(m.key)} ${m.version}`).join(', ') : 'None installed',
                },
                { label: 'Failed runs, 7 days', value: c.failedRuns7d },
                {
                  label: 'Setup version',
                  value: c.metadataVersion,
                  note: c.customizations > 0 ? `${String(c.customizations)} changes of their own` : 'No changes of their own',
                },
              ]}
            />
            <div className="grid min-w-0 gap-[18px] xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
              <div className="flex min-w-0 flex-col gap-5">
                <SetupBlock
                  live={live}
                  opened={opened}
                  onOpen={open}
                  setup={setup.data}
                  error={setup.error}
                  loading={setup.isLoading && opened}
                />
                {live && opened && runs.data ? <RunsBlock runs={runs.data} /> : null}
                {runs.isLoading ? <RunsLoading /> : null}
              </div>
              <Block title="What staff did">
                {can('clients.notes') ? <NoteInput tenantId={c.id} inputRef={noteRef} onAdded={() => void refresh()} /> : null}
                <Activity items={items} />
              </Block>
            </div>
          </>
        ) : null}
        {tab === 'inside' ? (
          <div className="flex min-w-0 flex-col gap-5">
            <SetupBlock
              live={live}
              opened={opened}
              onOpen={open}
              setup={setup.data}
              error={setup.error}
              loading={setup.isLoading && opened}
              full
            />
            {live && opened && runs.data ? <RunsBlock runs={runs.data} full /> : null}
            {runs.isLoading ? <RunsLoading /> : null}
          </div>
        ) : null}
        {tab === 'notes' ? (
          <Block title="Staff notes" end={<span className="text-xs text-ink-muted">Only staff see these</span>}>
            {can('clients.notes') ? <NoteInput tenantId={c.id} inputRef={noteRef} onAdded={() => void refresh()} /> : null}
            <Activity
              empty="No notes yet."
              items={notes.map((n) => ({
                key: n.id,
                who: n.staffName,
                staff: true,
                text: <b className="font-semibold">{n.staffName}</b>,
                detail: n.body,
                when: formatDateTime(n.createdAt),
              }))}
            />
          </Block>
        ) : null}
        {tab === 'log' ? (
          <Block title="Everything staff did about this workspace">
            <Activity items={items.filter((f) => f.key.startsWith('log-'))} />
          </Block>
        ) : null}
      </RecordBody>
      <ConfirmDialog
        open={dialog === 'suspend'}
        onOpenChange={(o) => {
          setDialog(o ? 'suspend' : undefined);
        }}
        title={`Suspend ${c.name}?`}
        description={`Every command and workflow stops until you restore it. Nothing is deleted. ${first} and their team see that it is suspended, and why.`}
        confirm="Suspend workspace"
        confirmIcon={Pause}
        reasonHint="kept in the action log and shown to the owner"
        code
        destructive
        onConfirm={({ reason, code }) => api.suspend(c.id, reason, code).then(refresh)}
      />
      <ConfirmDialog
        open={dialog === 'owners'}
        onOpenChange={(o) => {
          setDialog(o ? 'owners' : undefined);
        }}
        title={`Change the owners of ${c.name}?`}
        description="Only when no owner can do it themselves, and after you have confirmed the request with the business in writing. Every owner, old and new, is emailed."
        confirm="Change owners"
        confirmIcon={Crown}
        code
        destructive
        ready={newOwner !== ''}
        onConfirm={({ reason, code }) =>
          api.transferOwnership(c.id, { userId: newOwner, demoteOthers: demote, reason, code }).then(() => {
            void members.refetch();
            return refresh();
          })
        }
      >
        <FormField label="New owner">
          {(p) => (
            <OptionSelect
              {...p}
              value={newOwner}
              placeholder="Choose a member"
              loading={members.isLoading}
              onValueChange={setNewOwner}
              options={(members.data ?? [])
                .filter((m) => m.role !== 'owner')
                .map((m) => ({ value: m.userId, label: `${m.name} (${m.email}, ${m.role})` }))}
            />
          )}
        </FormField>
        <label className="flex items-center gap-2 text-sm text-ink">
          <Checkbox
            checked={demote}
            onCheckedChange={(v) => {
              setDemote(v === true);
            }}
          />
          Make the current owners admins
        </label>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'ai'}
        onOpenChange={(o) => {
          setDialog(o ? 'ai' : undefined);
        }}
        title={aiOff ? `Turn the AI composer back on for ${c.name}?` : `Turn the AI composer off for ${c.name}?`}
        description={
          aiOff
            ? 'It follows the platform again.'
            : 'People in this workspace see that it is turned off for now. Everything else keeps working.'
        }
        confirm={aiOff ? 'Turn back on' : 'Turn off'}
        confirmIcon={aiOff ? Sparkles : BotOff}
        onConfirm={({ reason }) => api.setWorkspaceSwitch('ai', c.id, aiOff ? null : false, reason).then(() => switches.refetch())}
      />
      <ConfirmDialog
        open={dialog === 'own'}
        onOpenChange={(o) => {
          setDialog(o ? 'own' : undefined);
        }}
        title={ownOn ? `Stop ${c.name} writing their own connectors?` : `Let ${c.name} write their own connectors?`}
        description={
          ownOn
            ? `Settings > Connectors closes for them${ownForAll ? ', although other workspaces keep it' : ''}. Connectors they already made stay, but they cannot change them.`
            : 'Settings > Connectors opens for their admins: they can write and import connectors only their workspace uses.'
        }
        confirm={ownOn ? 'Turn off here' : 'Turn on here'}
        confirmIcon={ownOn ? Unplug : Plug}
        onConfirm={({ reason }) => api.setWorkspaceSwitch('workspaceConnectors', c.id, ownNext, reason).then(() => switches.refetch())}
      />
      <ConfirmDialog
        open={dialog === 'restore'}
        onOpenChange={(o) => {
          setDialog(o ? 'restore' : undefined);
        }}
        title={`Restore ${c.name}?`}
        description="Commands work again and paused workflows carry on."
        confirm="Restore workspace"
        confirmIcon={Play}
        reasonHint="kept in the action log and shown to the owner"
        onConfirm={({ reason }) => api.restore(c.id, reason).then(refresh)}
      />
      <ConfirmDialog
        open={dialog === 'access'}
        onOpenChange={(o) => {
          setDialog(o ? 'access' : undefined);
        }}
        title="Ask the owner for support access"
        description={`${owner} sees your name and reason in their settings. With their yes you can read the setup and workflow runs, not records, until it ends.`}
        confirm="Send request"
        confirmIcon={LifeBuoy}
        reasonHint="shown to the owner"
        onConfirm={({ reason }) => api.requestAccess(c.id, reason, Number(hoursAsked)).then(refresh)}
      >
        <FormField label="For how long">
          {(p) => (
            <OptionSelect
              {...p}
              value={hoursAsked}
              onValueChange={setHoursAsked}
              options={(me.data?.grantHours ?? [1, 24, 72]).map((h) => ({ value: String(h), label: hours(h) }))}
            />
          )}
        </FormField>
      </ConfirmDialog>
    </div>
  );
}

function NoteInput({
  tenantId,
  inputRef,
  onAdded,
}: {
  tenantId: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onAdded: () => void;
}): ReactElement {
  const api = useApi();
  const [body, setBody] = useState('');
  const add = useMutation({
    mutationFn: () => api.addNote(tenantId, body),
    onSuccess: () => {
      setBody('');
      onAdded();
    },
  });
  return (
    <div className="flex flex-col gap-1.5">
      <Input
        ref={inputRef}
        aria-label="Write a staff note"
        placeholder="Write a note only staff see, Enter to add"
        className="h-9 rounded-[9px]"
        value={body}
        disabled={add.isPending}
        onChange={(e) => {
          setBody(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && body.trim() !== '') add.mutate();
        }}
      />
      {add.error ? <ErrorNote error={add.error} /> : null}
    </div>
  );
}

function SetupBlock({
  live,
  opened,
  onOpen,
  setup,
  error,
  loading,
  full,
}: {
  live: boolean;
  opened: boolean;
  onOpen: () => void;
  setup: Setup | undefined;
  error: unknown;
  loading: boolean;
  full?: boolean;
}): ReactElement {
  return (
    <Block
      title="Their setup"
      end={
        <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
          <Eye aria-hidden className="size-3.5" />
          Each look is logged
        </span>
      }
    >
      {!live ? (
        <Panel>
          <p className="flex items-start gap-2 px-3 py-3 text-sm text-ink-muted">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
            Ask the owner for access to see their objects, workflows and runs. Records are never shown.
          </p>
        </Panel>
      ) : !opened ? (
        <Panel>
          <div className="flex flex-wrap items-center gap-3 px-3 py-3 text-sm">
            <span className="flex-1 text-ink-muted">The owner gave you read access. Opening it is recorded and shown to them.</span>
            <Button variant="outline" className="h-8 rounded-lg px-3 font-medium" onClick={onOpen}>
              <Eye aria-hidden />
              Open setup
            </Button>
          </div>
        </Panel>
      ) : error ? (
        <ErrorNote error={error} />
      ) : loading || !setup ? (
        <Panel>
          <Loading label="Opening their setup" className="divide-y divide-neutral-soft">
            <PanelRowsLoading rows={6} />
          </Loading>
        </Panel>
      ) : (
        <Panel
          footer={
            <>
              <span>
                {setup.workflows.length} workflows, {setup.components.find((x) => x.type === 'report')?.count ?? 0} reports
              </span>
              <span>Records are not shown</span>
            </>
          }
        >
          {setup.objects.map((o) => (
            <div key={o.key} className="px-3 py-2">
              <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3">
                <span className="truncate font-medium text-ink">{o.label}</span>
                <span className="ew-figures text-ink-muted">{o.fields.length} fields</span>
                <span className="min-w-[84px] text-right text-[12.5px] text-ink-muted">
                  {o.module !== null ? moduleName(o.module) : 'Their own'}
                </span>
              </div>
              {full === true ? (
                <p className="mt-0.5 text-xs text-ink-muted">{o.fields.map((f) => `${f.key}: ${f.type}`).join(', ')}</p>
              ) : null}
            </div>
          ))}
        </Panel>
      )}
    </Block>
  );
}

const DAYS = 7;

/** A week of workflow runs on its way: a square for each day. */
function RunsLoading(): ReactElement {
  return (
    <Loading label="Loading workflow runs">
      <Block title="Workflow runs, last 7 days">
        <div className="grid grid-cols-7 gap-1">
          {times(DAYS).map((d) => (
            <BoxSkeleton key={d} className="h-[26px] rounded-[5px]" />
          ))}
        </div>
      </Block>
    </Loading>
  );
}

function RunsBlock({ runs, full }: { runs: readonly Run[]; full?: boolean }): ReactElement {
  const days = Array.from({ length: DAYS }, (_, i) => {
    const d = new Date(Date.now() - (DAYS - 1 - i) * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const on = runs.filter((r) => r.startedAt.slice(0, 10) === key);
    const failed = on.some((r) => r.status === 'failed');
    return {
      key,
      label: d.toLocaleDateString('en-GB', { weekday: 'short' }),
      state: on.length === 0 ? 'none' : failed ? 'failed' : 'ok',
      count: on.length,
    };
  });
  const failed = runs.filter((r) => r.status === 'failed');
  return (
    <Block title="Workflow runs, last 7 days">
      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => (
          <span
            key={d.key}
            title={`${d.label}: ${String(d.count)} runs`}
            className={
              d.state === 'none'
                ? 'h-[26px] rounded-[5px] bg-neutral-soft'
                : d.state === 'failed'
                  ? 'h-[26px] rounded-[5px] bg-dot-refused'
                  : 'h-[26px] rounded-[5px] bg-dot-settled'
            }
          />
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-ink-muted">
        {days.map((d) => (
          <span key={d.key}>{d.label}</span>
        ))}
      </div>
      {full === true ? (
        failed.length === 0 ? (
          <p className="text-sm text-ink-muted">No failed runs.</p>
        ) : (
          <Panel>
            {failed.map((r) => (
              <div key={r.id} className="px-3 py-2 text-sm">
                <span className="font-medium text-ink">{r.workflow}</span>{' '}
                <span className="ew-figures text-ink-muted">{formatDateTime(r.startedAt)}</span>
                {r.error ? (
                  <span className="block text-xs text-refused">
                    {r.error.step !== undefined ? `${r.error.step}: ` : ''}
                    {r.error.message}
                  </span>
                ) : null}
              </div>
            ))}
          </Panel>
        )
      ) : null}
    </Block>
  );
}

/** The signed-in support person's own requests and access, as a list. */
export function MyAccess(): ReactElement {
  const api = useApi();
  const list = useQuery({ queryKey: ['my-access'], queryFn: () => api.myAccess() });
  const rows = list.data ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListHeader title="My support access" />
      {list.error ? (
        <div className="px-6">
          <ErrorNote error={list.error} />
        </div>
      ) : null}
      <div className="pt-2.5">
        <DataTable<Grant>
          label="Your support access"
          minWidth={760}
          rows={rows}
          loading={list.isLoading}
          rowKey={(g) => g.id}
          marked={(g) => g.status === 'approved'}
          columns={[
            {
              key: 'ws',
              label: 'Workspace',
              cell: (g) => (
                <Link to={`/clients/${g.tenantId}`} className="font-semibold text-ink hover:underline">
                  {g.workspaceName ?? g.tenantId}
                </Link>
              ),
            },
            { key: 'reason', label: 'Reason', cell: (g) => <span className="text-neutral-ink">{g.reason}</span> },
            { key: 'hours', label: 'For', cell: (g) => hours(g.hours) },
            { key: 'status', label: 'Status', cell: (g) => <GrantPill status={g.status} /> },
            {
              key: 'when',
              label: 'When',
              cell: (g) => (
                <span className="text-ink-muted">
                  {g.status === 'approved' && g.expiresAt !== undefined ? `until ${formatDateTime(g.expiresAt)}` : when(g.requestedAt)}
                </span>
              ),
            },
          ]}
        />
      </div>
      <ListFooter
        left={
          list.isLoading ? (
            <TextSkeleton className="w-24" />
          ) : rows.length === 0 ? (
            'You have not asked for access. Ask from a client’s page.'
          ) : (
            `${String(rows.length)} requests`
          )
        }
      />
    </div>
  );
}
