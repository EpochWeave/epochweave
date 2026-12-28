import { Button, FormField, Input, OptionSelect, Textarea, Loading } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Power, PowerOff, RotateCcw, Square } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { Announcement, Health, Switch } from '../api';
import {
  Block,
  ConfirmDialog,
  ErrorNote,
  ListHeader,
  Panel,
  Pill,
  Tiles,
  ViewTabs,
  when,
  type Tone,
  FiguresLoading,
  PanelRowsLoading,
} from '../kit';
import { useApi, useCan } from '../session';

type View = 'health' | 'switches' | 'notices';

/** The platform (ADR 0034): how it is doing, the features staff can turn off, and notices for customers. */
export function Platform(): ReactElement {
  const [view, setView] = useState<View>('health');
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListHeader title="Platform" />
      <ViewTabs<View>
        value={view}
        onChange={setView}
        tabs={[
          { key: 'health', label: 'Health' },
          { key: 'switches', label: 'Switches' },
          { key: 'notices', label: 'Notices' },
        ]}
      />
      <div className="flex flex-col gap-6 px-6 py-5">
        {view === 'health' ? <HealthView /> : view === 'switches' ? <Switches /> : <Notices />}
      </div>
    </div>
  );
}

const megabytes = (n: number): string => `${(n / 1_048_576).toLocaleString('en-GB', { maximumFractionDigits: 0 })} MB`;
const seconds = (n: number): string => (n < 120 ? `${String(n)} s` : `${String(Math.round(n / 60))} min`);

function HealthView(): ReactElement {
  const api = useApi();
  const h = useQuery({ queryKey: ['health'], queryFn: () => api.health(), refetchInterval: 30_000 });
  if (h.isLoading)
    return (
      <FiguresLoading
        blocks={[
          { title: 'Events and workflows', figures: ['Events waiting', 'Deliveries retrying', 'Dead deliveries', 'Failed runs, 24 h'] },
          { title: 'Workspaces', figures: ['Workspaces', 'Suspended', 'Being deleted', 'Deleted'] },
          { title: 'Services', figures: ['Database', 'Migrations applied', 'Permission changes queued', 'Newest exchange rates'] },
        ]}
      />
    );
  if (h.error || !h.data) return <ErrorNote error={h.error} />;
  const d: Health = h.data;
  const late = d.events.oldestSeconds > 60;
  return (
    <>
      <Block
        title="Events and workflows"
        end={<span className="text-xs text-ink-muted">Checked {when(d.checkedAt)}, every 30 seconds</span>}
      >
        <Tiles
          items={[
            {
              label: 'Events waiting',
              value: d.events.waiting,
              note: d.events.waiting > 0 ? `oldest ${seconds(d.events.oldestSeconds)}` : 'none',
            },
            { label: 'Deliveries retrying', value: d.events.retrying },
            {
              label: 'Dead deliveries',
              value: <span className={d.events.dead > 0 ? 'text-refused' : ''}>{d.events.dead}</span>,
              note: 'gave up after 8 tries',
            },
            {
              label: 'Failed runs, 24 h',
              value: d.workflows.failed24h,
              note: `${String(d.workflows.running)} running, ${String(d.workflows.waiting)} waiting`,
            },
          ]}
        />
        {late ? (
          <p role="status" className="rounded-lg bg-attention-soft px-3 py-2 text-[13px] text-ink">
            Events are waiting longer than a minute. Check that the worker is running and ready.
          </p>
        ) : null}
      </Block>
      <Block title="Workspaces">
        <Tiles
          items={[
            { label: 'Workspaces', value: d.workspaces.total },
            { label: 'Suspended', value: d.workspaces.suspended },
            { label: 'Being deleted', value: d.workspaces.closing, note: 'owners asked; 30-day wait' },
            { label: 'Deleted', value: d.workspaces.deleted },
          ]}
        />
      </Block>
      <Block title="Services">
        <Tiles
          items={[
            {
              label: 'Database',
              value: d.database.ok ? 'Answering' : 'Down',
              note: `${String(d.database.latencyMs)} ms, ${megabytes(d.database.sizeBytes)}`,
            },
            {
              label: 'Migrations applied',
              value: d.database.migrations,
              note: d.database.latestMigration !== null ? `latest ${d.database.latestMigration}` : undefined,
            },
            { label: 'Permission changes queued', value: d.permissions.queued, note: 'applied by the worker' },
            { label: 'Newest exchange rates', value: <span className="text-sm">{d.rates.newestDay ?? 'none yet'}</span> },
          ]}
        />
      </Block>
    </>
  );
}

/** Workspaces where a feature is not as the platform has it, each with a way back. */
function Exceptions({
  word,
  of,
  onFollow,
}: {
  word: 'On' | 'Off';
  of: Switch['onIn'];
  onFollow: ((w: Switch['onIn'][number]) => void) | undefined;
}): ReactElement | null {
  if (of.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 rounded-lg bg-sunken px-3 py-2 text-[13px]">
      {of.map((w) => (
        <li key={w.tenantId} className="flex items-center gap-2">
          <span className="flex-1">
            {word} for{' '}
            <Link to={`/clients/${w.tenantId}`} className="font-medium text-ink hover:underline">
              {w.name}
            </Link>
          </span>
          {onFollow !== undefined ? (
            <Button
              variant="ghost"
              className="h-7 rounded-md px-2 text-[13px] font-medium"
              onClick={() => {
                onFollow(w);
              }}
            >
              Follow the platform
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

type SwitchDialog = { kind: 'platform'; s: Switch } | { kind: 'workspace'; s: Switch; tenantId: string; name: string };

function Switches(): ReactElement {
  const api = useApi();
  const can = useCan();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['switches'], queryFn: () => api.switches() });
  const [dialog, setDialog] = useState<SwitchDialog | undefined>(undefined);
  const done = (s: Switch[]) => {
    qc.setQueryData(['switches'], s);
  };
  if (list.isLoading)
    return (
      <Block title="Features">
        <Panel>
          <Loading label="Loading features" className="divide-y divide-neutral-soft">
            <PanelRowsLoading rows={5} lines={3} />
          </Loading>
        </Panel>
      </Block>
    );
  if (list.error || !list.data) return <ErrorNote error={list.error} />;
  const manage = can('platform.switches');
  const follow =
    (s: Switch) =>
    (w: { tenantId: string; name: string }): void => {
      setDialog({ kind: 'workspace', s, tenantId: w.tenantId, name: w.name });
    };
  const turningOff = dialog?.kind === 'platform' && dialog.s.enabled;
  return (
    <Block title="Features">
      <Panel>
        {list.data.map((s) => (
          <div key={s.key} className="flex flex-col gap-2 px-3 py-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">{s.label}</p>
                <p className="text-[13px] text-ink-muted">{s.description}</p>
                {s.updatedBy !== null && s.updatedAt !== null ? (
                  <p className="text-xs text-ink-muted">
                    Last changed by {s.updatedBy}, {when(s.updatedAt)}
                  </p>
                ) : null}
              </div>
              <Pill tone={s.enabled ? 'settled' : 'refused'}>
                {s.enabled
                  ? s.offIn.length > 0
                    ? 'On, except below'
                    : 'On for everyone'
                  : s.onIn.length > 0
                    ? 'Off, except below'
                    : 'Off for everyone'}
              </Pill>
              {manage ? (
                <Button
                  variant="outline"
                  className={
                    s.enabled ? 'h-8 rounded-lg px-3 font-medium text-refused hover:text-refused' : 'h-8 rounded-lg px-3 font-medium'
                  }
                  onClick={() => {
                    setDialog({ kind: 'platform', s });
                  }}
                >
                  {s.enabled ? 'Turn off' : 'Turn on'}
                </Button>
              ) : null}
            </div>
            <Exceptions word="On" of={s.onIn} onFollow={manage ? follow(s) : undefined} />
            <Exceptions word="Off" of={s.offIn} onFollow={manage ? follow(s) : undefined} />
          </div>
        ))}
      </Panel>
      <ConfirmDialog
        open={dialog?.kind === 'platform'}
        onOpenChange={(o) => {
          if (!o) setDialog(undefined);
        }}
        title={dialog ? `${turningOff ? 'Turn off' : 'Turn on'} ${dialog.s.label.toLowerCase()} for everyone?` : ''}
        description={
          turningOff
            ? dialog.s.optIn
              ? 'Workspaces lose it within ten seconds, except those turned on one by one, which keep it.'
              : 'Every workspace loses it at once (other servers within ten seconds). People see that it is turned off for now.'
            : dialog?.s.offIn.length
              ? 'Every workspace gets it, except those turned off one by one.'
              : 'Every workspace gets it.'
        }
        confirm={turningOff ? 'Turn off' : 'Turn on'}
        confirmIcon={turningOff ? PowerOff : Power}
        code={turningOff}
        destructive={turningOff}
        onConfirm={({ reason, code }) =>
          dialog?.kind === 'platform'
            ? api.setSwitch(dialog.s.key, !dialog.s.enabled, reason, turningOff ? code : undefined).then(done)
            : Promise.resolve()
        }
      />
      <ConfirmDialog
        open={dialog?.kind === 'workspace'}
        onOpenChange={(o) => {
          if (!o) setDialog(undefined);
        }}
        title={dialog?.kind === 'workspace' ? `${dialog.s.label} for ${dialog.name}: follow the platform?` : ''}
        description="The workspace's own setting goes; it has the feature whenever the platform does."
        confirm="Follow the platform"
        confirmIcon={RotateCcw}
        onConfirm={({ reason }) =>
          dialog?.kind === 'workspace' ? api.setWorkspaceSwitch(dialog.s.key, dialog.tenantId, null, reason).then(done) : Promise.resolve()
        }
      />
    </Block>
  );
}

const NOTICE: Record<Announcement['state'], { label: string; tone: Tone }> = {
  scheduled: { label: 'Scheduled', tone: 'info' },
  showing: { label: 'Showing', tone: 'settled' },
  over: { label: 'Over', tone: 'neutral' },
};

/** A datetime-local value (the browser's own time) as an ISO time, or undefined when empty. */
const localToIso = (v: string): string | undefined => (v === '' ? undefined : new Date(v).toISOString());

function Notices(): ReactElement {
  const api = useApi();
  const can = useCan();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['announcements'], queryFn: () => api.announcements() });
  const [creating, setCreating] = useState(false);
  const [ending, setEnding] = useState<Announcement | undefined>(undefined);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tone, setTone] = useState<'info' | 'attention'>('info');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const done = () => qc.invalidateQueries({ queryKey: ['announcements'] });
  const manage = can('announcements.manage');
  if (list.isLoading)
    return (
      <Block title="Notices for customers">
        <Panel>
          <Loading label="Loading notices" className="divide-y divide-neutral-soft">
            <PanelRowsLoading rows={3} lines={2} />
          </Loading>
        </Panel>
      </Block>
    );
  if (list.error || !list.data) return <ErrorNote error={list.error} />;
  return (
    <Block
      title="Notices for customers"
      end={
        manage ? (
          <Button
            className="h-9 rounded-[9px] pl-3 pr-3.5 font-semibold"
            onClick={() => {
              setTitle('');
              setBody('');
              setTone('info');
              setStart('');
              setEnd('');
              setCreating(true);
            }}
          >
            <Megaphone aria-hidden />
            New notice
          </Button>
        ) : undefined
      }
    >
      <p className="text-[13px] text-ink-muted">
        A notice shows at the top of the app for everyone who is signed in, from its start until its end. Each person can close it.
      </p>
      {list.data.length === 0 ? (
        <p className="text-sm text-ink-muted">No notices yet.</p>
      ) : (
        <Panel>
          {list.data.map((n) => (
            <div key={n.id} className="flex flex-wrap items-start gap-3 px-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">
                  {n.title}
                  {n.tone === 'attention' ? <span className="ml-2 text-xs font-normal text-attention">needs attention</span> : null}
                </p>
                {n.body !== '' ? <p className="text-[13.5px] text-ink">{n.body}</p> : null}
                <p className="text-xs text-ink-muted">
                  {when(n.startsAt)}
                  {n.endsAt !== null ? ` to ${when(n.endsAt)}` : ', until ended'} · by {n.createdBy}
                </p>
              </div>
              <Pill tone={NOTICE[n.state].tone}>{NOTICE[n.state].label}</Pill>
              {manage && n.state !== 'over' ? (
                <Button
                  variant="outline"
                  className="h-8 rounded-lg px-3 font-medium"
                  onClick={() => {
                    setEnding(n);
                  }}
                >
                  End
                </Button>
              ) : null}
            </div>
          ))}
        </Panel>
      )}
      <ConfirmDialog
        open={creating}
        onOpenChange={setCreating}
        title="New notice"
        description="Customers read it in the app. Keep it short and say what they need to do, if anything."
        confirm="Publish notice"
        confirmIcon={Megaphone}
        onConfirm={({ reason }) =>
          api
            .announce({
              title,
              body,
              tone,
              ...(localToIso(start) ? { startsAt: localToIso(start) } : {}),
              endsAt: localToIso(end) ?? null,
              reason,
            })
            .then(done)
        }
      >
        <FormField label="Title">
          {(p) => (
            <Input
              {...p}
              value={title}
              maxLength={120}
              onChange={(e) => {
                setTitle(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="Message" hint="Optional, up to 1,000 characters.">
          {(p) => (
            <Textarea
              {...p}
              value={body}
              maxLength={1000}
              rows={3}
              onChange={(e) => {
                setBody(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="Look">
          {(p) => (
            <OptionSelect
              {...p}
              value={tone}
              onValueChange={(v) => {
                setTone(v === 'attention' ? 'attention' : 'info');
              }}
              options={[
                { value: 'info', label: 'News' },
                { value: 'attention', label: 'Needs attention (amber)' },
              ]}
            />
          )}
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Starts" hint="Empty: now.">
            {(p) => (
              <Input
                {...p}
                type="datetime-local"
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField label="Ends" hint="Empty: until ended.">
            {(p) => (
              <Input
                {...p}
                type="datetime-local"
                value={end}
                onChange={(e) => {
                  setEnd(e.target.value);
                }}
              />
            )}
          </FormField>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={ending !== undefined}
        onOpenChange={(o) => {
          if (!o) setEnding(undefined);
        }}
        title={`End “${ending?.title ?? ''}”?`}
        description="It stops showing at once."
        confirm="End notice"
        confirmIcon={Square}
        onConfirm={({ reason }) => (ending ? api.endAnnouncement(ending.id, reason).then(done) : Promise.resolve())}
      />
    </Block>
  );
}
