import {
  Button,
  FormField,
  Input,
  OptionSelect,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  formatDate,
  formatDateTime,
} from '@ew/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState, type ReactElement } from 'react';
import { Link, useParams } from 'react-router';
import type { Client, Grant } from '../api';
import { useApi, useCan, useMe } from '../session';
import { ActionDialog, ErrorNote, Facts, Loading, LogList, PageHeader, Section } from '../ui';

const GRANT: Record<Grant['status'], { label: string; tone: 'neutral' | 'settled' | 'attention' | 'refused' }> = {
  requested: { label: 'Waiting for the owner', tone: 'attention' },
  approved: { label: 'Open', tone: 'settled' },
  declined: { label: 'Declined', tone: 'refused' },
  ended: { label: 'Ended', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
};

export function GrantBadge({ status }: { status: Grant['status'] }): ReactElement {
  return <StatusBadge tone={GRANT[status].tone}>{GRANT[status].label}</StatusBadge>;
}

/** Workspaces: facts only, never records. */
export function Clients(): ReactElement {
  const api = useApi();
  const [search, setSearch] = useState('');
  const q = useDeferredValue(search.trim());
  const list = useQuery({ queryKey: ['clients', q], queryFn: () => api.clients(q) });
  return (
    <>
      <PageHeader title="Clients" />
      <div className="flex flex-col gap-4 px-6 py-5">
        <Input
          aria-label="Find a workspace"
          placeholder="Find by workspace name, owner email or id"
          className="max-w-[420px]"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
        />
        {list.error ? <ErrorNote error={list.error} /> : null}
        {list.isLoading ? (
          <Loading />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Workspace</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead className="text-right">Members</TableHead>
                <TableHead>Modules</TableHead>
                <TableHead className="text-right">Failed runs, 7 days</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(list.data ?? []).map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link to={`/clients/${c.id}`} className="font-medium text-ink hover:underline">
                      {c.name}
                    </Link>
                    {c.sandboxOf !== null ? <span className="ml-2 text-xs text-ink-muted">sandbox</span> : null}
                  </TableCell>
                  <TableCell className="text-ink-muted">{c.ownerEmail ?? 'None'}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.members}</TableCell>
                  <TableCell className="text-ink-muted">
                    {c.modules.length === 0 ? 'None' : c.modules.map((m) => m.key).join(', ')}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{c.failedRuns7d}</TableCell>
                  <TableCell className="text-ink-muted tabular-nums">{formatDate(c.createdAt.slice(0, 10))}</TableCell>
                  <TableCell>
                    <ClientStatus c={c} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {list.data?.length === 0 ? <p className="text-sm text-ink-muted">No workspace matches.</p> : null}
      </div>
    </>
  );
}

function ClientStatus({ c }: { c: Client }): ReactElement {
  if (c.suspended) return <StatusBadge tone="refused">Suspended</StatusBadge>;
  if (c.openAccess > 0) return <StatusBadge tone="attention">Support has access</StatusBadge>;
  return <StatusBadge tone="settled">Active</StatusBadge>;
}

/** One workspace: facts, staff notes, support access, and what staff did about it. */
export function ClientPage(): ReactElement {
  const { id = '' } = useParams();
  const api = useApi();
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['client', id], queryFn: () => api.client(id) });
  const [dialog, setDialog] = useState<'suspend' | 'restore' | 'access' | undefined>(undefined);
  const [hours, setHours] = useState('24');
  const refresh = () => qc.invalidateQueries({ queryKey: ['client', id] });
  if (data.isLoading) return <Loading />;
  if (data.error || !data.data)
    return (
      <div className="p-6">
        <ErrorNote error={data.error} />
      </div>
    );
  const { client: c, notes, access, activity } = data.data;
  const mine = access.find((g) => g.staffId === me.data?.staff.id && (g.status === 'approved' || g.status === 'requested'));
  return (
    <>
      <PageHeader
        context={
          <Link to="/clients" className="hover:text-ink hover:underline">
            Clients
          </Link>
        }
        title={c.name}
        actions={
          <>
            {can('support.access') && mine === undefined ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog('access');
                }}
              >
                Ask for support access
              </Button>
            ) : null}
            {can('clients.suspend') ? (
              c.suspended ? (
                <Button
                  onClick={() => {
                    setDialog('restore');
                  }}
                >
                  Restore workspace
                </Button>
              ) : (
                <Button
                  variant="destructive"
                  onClick={() => {
                    setDialog('suspend');
                  }}
                >
                  Suspend workspace
                </Button>
              )
            ) : null}
          </>
        }
      />
      <div className="grid gap-8 px-6 py-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-8">
          {c.suspended ? (
            <p role="status" className="rounded-control border border-refused/20 bg-refused-soft px-3 py-2 text-sm text-refused">
              Suspended {formatDateTime(c.suspended.at)}: {c.suspended.reason}
            </p>
          ) : null}
          <Section title="Facts">
            <Facts
              items={[
                ['Owner', c.ownerEmail ?? 'None'],
                ['Members', c.members],
                ['Created', formatDateTime(c.createdAt)],
                ['Setup version', c.metadataVersion],
                ['Modules', c.modules.length === 0 ? 'None' : c.modules.map((m) => `${m.key} ${m.version}`).join(', ')],
                ['Failed runs, 7 days', c.failedRuns7d],
                [
                  'Workspace id',
                  <code key="id" className="text-[13px]">
                    {c.id}
                  </code>,
                ],
              ]}
            />
          </Section>
          {mine?.status === 'approved' ? <Inside tenantId={c.id} until={mine.expiresAt} /> : null}
          <Section title="Support access">
            {access.length === 0 ? (
              <p className="text-sm text-ink-muted">Nobody has asked.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-hairline text-sm">
                {access.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <span className="font-medium text-ink">{g.staffName}</span>
                    <span className="text-ink-muted">
                      {g.hours} h, asked {formatDateTime(g.requestedAt)}
                    </span>
                    <GrantBadge status={g.status} />
                    <span className="basis-full text-[13px] text-ink-muted">{g.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="What staff did">
            <LogList entries={activity} />
          </Section>
        </div>
        <Notes tenantId={c.id} notes={notes} canWrite={can('clients.notes')} />
      </div>
      <ActionDialog
        open={dialog === 'suspend'}
        onOpenChange={(o) => {
          setDialog(o ? 'suspend' : undefined);
        }}
        title={`Suspend ${c.name}?`}
        description="Every command and workflow stops until it is restored. Nothing is deleted. Its owners see that it is suspended and why."
        confirm="Suspend workspace"
        code
        destructive
        onConfirm={({ reason, code }) => api.suspend(c.id, reason, code).then(refresh)}
      />
      <ActionDialog
        open={dialog === 'restore'}
        onOpenChange={(o) => {
          setDialog(o ? 'restore' : undefined);
        }}
        title={`Restore ${c.name}?`}
        description="Commands work again and paused workflows carry on."
        confirm="Restore workspace"
        onConfirm={({ reason }) => api.restore(c.id, reason).then(refresh)}
      />
      <ActionDialog
        open={dialog === 'access'}
        onOpenChange={(o) => {
          setDialog(o ? 'access' : undefined);
        }}
        title="Ask the owners for support access"
        description="Its owners see your name and reason in their settings. With their yes you can read the setup and workflow runs, not records, until it ends."
        confirm="Send request"
        onConfirm={({ reason }) => api.requestAccess(c.id, reason, Number(hours)).then(refresh)}
      >
        <FormField label="For how long">
          {(p) => (
            <OptionSelect
              {...p}
              value={hours}
              onValueChange={setHours}
              options={(me.data?.grantHours ?? [1, 24, 72]).map((h) => ({
                value: String(h),
                label: h === 1 ? '1 hour' : `${String(h)} hours`,
              }))}
            />
          )}
        </FormField>
      </ActionDialog>
    </>
  );
}

/** The workspace's setup and runs, read under the owners' grant. Each read is logged. */
function Inside({ tenantId, until }: { tenantId: string; until: string | undefined }): ReactElement {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const setup = useQuery({ queryKey: ['setup', tenantId], queryFn: () => api.setup(tenantId), enabled: open });
  const runs = useQuery({ queryKey: ['runs', tenantId], queryFn: () => api.runs(tenantId, 'failed'), enabled: open });
  return (
    <Section title="Inside the workspace">
      <p className="text-[13px] text-ink-muted">
        The owners gave you read access{until !== undefined ? ` until ${formatDateTime(until)}` : ''}. Opening it is recorded and shown to
        them.
      </p>
      {!open ? (
        <Button
          variant="outline"
          className="self-start"
          onClick={() => {
            setOpen(true);
          }}
        >
          Open setup and failed runs
        </Button>
      ) : null}
      {setup.error ? <ErrorNote error={setup.error} /> : null}
      {setup.data ? (
        <div className="flex flex-col gap-4 text-sm">
          <Facts
            items={[
              ['Setup version', setup.data.metadataVersion],
              ['Their own changes', setup.data.customizations],
              ['Components', setup.data.components.map((x) => `${String(x.count)} ${x.type}`).join(', ')],
              ['Workflows', setup.data.workflows.length === 0 ? 'None' : setup.data.workflows.map((w) => w.name).join(', ')],
            ]}
          />
          <ul className="flex flex-col gap-1.5">
            {setup.data.objects.map((o) => (
              <li key={o.key}>
                <span className="font-medium text-ink">{o.label}</span> <span className="text-ink-muted">({o.key})</span>
                <span className="block text-[13px] text-ink-muted">{o.fields.map((f) => `${f.key}: ${f.type}`).join(', ')}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {runs.data ? (
        runs.data.length === 0 ? (
          <p className="text-sm text-ink-muted">No failed runs.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-hairline text-sm">
            {runs.data.map((r) => (
              <li key={r.id} className="py-2">
                <span className="font-medium text-ink">{r.workflow}</span>{' '}
                <span className="text-ink-muted tabular-nums">{formatDateTime(r.startedAt)}</span>
                {r.error ? (
                  <span className="block text-[13px] text-refused">
                    {r.error.step !== undefined ? `${r.error.step}: ` : ''}
                    {r.error.message}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )
      ) : null}
    </Section>
  );
}

function Notes({
  tenantId,
  notes,
  canWrite,
}: {
  tenantId: string;
  notes: readonly { id: string; staffName: string; body: string; createdAt: string }[];
  canWrite: boolean;
}): ReactElement {
  const api = useApi();
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const add = useMutation({
    mutationFn: () => api.addNote(tenantId, body),
    onSuccess: () => {
      setBody('');
      void qc.invalidateQueries({ queryKey: ['client', tenantId] });
    },
  });
  return (
    <Section title="Staff notes">
      <p className="text-[13px] text-ink-muted">Only staff see these.</p>
      {canWrite ? (
        <div className="flex flex-col gap-2">
          <FormField label="New note">
            {(p) => (
              <Textarea
                {...p}
                rows={3}
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                }}
              />
            )}
          </FormField>
          {add.error ? <ErrorNote error={add.error} /> : null}
          <Button
            className="self-start"
            disabled={body.trim() === '' || add.isPending}
            onClick={() => {
              add.mutate();
            }}
          >
            Add note
          </Button>
        </div>
      ) : null}
      <ul className="flex flex-col divide-y divide-hairline text-sm">
        {notes.map((n) => (
          <li key={n.id} className="py-2">
            <span className="text-ink-muted">
              {n.staffName}, {formatDateTime(n.createdAt)}
            </span>
            <p className="whitespace-pre-wrap text-ink">{n.body}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The signed-in support person's own requests and grants. */
export function MyAccess(): ReactElement {
  const api = useApi();
  const list = useQuery({ queryKey: ['my-access'], queryFn: () => api.myAccess() });
  return (
    <>
      <PageHeader title="My support access" />
      <div className="flex flex-col gap-3 px-6 py-5">
        {list.error ? <ErrorNote error={list.error} /> : null}
        {list.isLoading ? <Loading /> : null}
        {list.data?.length === 0 ? (
          <p className="text-sm text-ink-muted">You have not asked for access. Ask from a client's page.</p>
        ) : null}
        <ul className="flex flex-col divide-y divide-hairline text-sm">
          {(list.data ?? []).map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <Link to={`/clients/${g.tenantId}`} className="font-medium text-ink hover:underline">
                {g.workspaceName ?? g.tenantId}
              </Link>
              <GrantBadge status={g.status} />
              <span className="text-ink-muted">
                {g.status === 'approved' && g.expiresAt !== undefined
                  ? `until ${formatDateTime(g.expiresAt)}`
                  : `asked ${formatDateTime(g.requestedAt)}`}
              </span>
              <span className="basis-full text-[13px] text-ink-muted">{g.reason}</span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
