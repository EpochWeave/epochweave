import { ActionMenu, Button, type CommandMenuItem, CommandMenu, Kbd, SimpleDialog, useCommandShortcut } from '@ew/ui/components';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronsUpDown,
  House,
  Inbox,
  Menu as MenuIcon,
  Plus,
  Search,
  Settings,
  Shapes,
  Sparkles,
  Table2,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState, type ReactElement } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import { useSession } from '../app/session';
import { applyTheme, readTheme, type Theme } from '../app/theme';
import { ErrorNote, Loading } from '../app/ui';
import { WorkspaceProvider, useRead, useWorkspace } from '../app/workspace';

/** "/" goes to your first workspace. */
export function Home(): ReactElement {
  const { api } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.me() });
  if (me.error)
    return (
      <div className="p-6">
        <ErrorNote error={me.error} />
      </div>
    );
  if (!me.data) return <Loading />;
  const first = me.data.workspaces[0];
  return first ? (
    <Navigate to={`/w/${first.tenantId}`} replace />
  ) : (
    <p className="p-6 text-ink-muted">You are not a member of any workspace yet. Ask for an invitation, or create one.</p>
  );
}

/** Pages that need a session send people to sign in and back. */
export function RequireSession(): ReactElement {
  const { signedIn } = useSession();
  const loc = useLocation();
  if (!signedIn) return <Navigate to={`/sign-in?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <Outlet />;
}

export function WorkspaceShell(): ReactElement {
  const { workspaceId = '' } = useParams();
  return (
    <WorkspaceProvider
      key={workspaceId}
      id={workspaceId}
      fallback={({ error }) =>
        error !== undefined ? (
          <div className="p-6">
            <ErrorNote error={error} />
          </div>
        ) : (
          <Loading label="Opening the workspace" />
        )
      }
    >
      <Frame />
    </WorkspaceProvider>
  );
}

interface NavItem {
  readonly to: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** An object's key: the item shows how many records it has. */
  readonly object?: string;
  /** The inbox: the item shows how many tasks wait. */
  readonly tasks?: boolean;
  readonly end?: boolean;
}

function useNav(): { group: string; items: NavItem[] }[] {
  const { id, meta, can } = useWorkspace();
  const base = `/w/${id}`;
  return [
    { group: '', items: [{ to: base, label: 'Home', icon: House, end: true }] },
    {
      group: 'Records',
      items: meta.objects().map((o) => ({ to: `${base}/o/${o.props.key}`, label: o.props.labelPlural, icon: Table2, object: o.props.key })),
    },
    {
      group: 'Work',
      items: [
        { to: `${base}/inbox`, label: 'Inbox', icon: Inbox, tasks: true },
        { to: `${base}/runs`, label: 'Workflow runs', icon: Workflow },
      ],
    },
    {
      group: 'Workspace',
      items: [
        ...(can('manageMetadata')
          ? [
              { to: `${base}/builder`, label: 'Builder', icon: Shapes },
              { to: `${base}/compose`, label: 'Build with AI', icon: Sparkles },
            ]
          : []),
        { to: `${base}/settings`, label: 'Settings', icon: Settings },
      ],
    },
  ];
}

function RecordCount({ object }: { object: string }): ReactElement | null {
  const count = useRead<{ total: number }>('records.count', { object });
  return count.data ? <span className="ew-figures text-xs text-ink-faint">{count.data.total}</span> : null;
}

function TaskCount(): ReactElement | null {
  const tasks = useRead<{ status: string }[]>('workflows.tasks');
  const open = (tasks.data ?? []).filter((t) => t.status === 'open').length;
  return open > 0 ? <span className="rounded-full bg-thread px-1.5 text-xs font-medium text-thread-ink">{open}</span> : null;
}

/** The workspace's name, opening a menu: settings, look, signing out. */
function WorkspaceMenu({ name, onSignOut }: { name: string; onSignOut: () => void }): ReactElement {
  const { id } = useWorkspace();
  const navigate = useNavigate();
  const [theme, setTheme] = useState<Theme>(readTheme);
  const pick = (t: Theme): void => {
    applyTheme(t);
    setTheme(t);
  };
  return (
    <ActionMenu
      label="Workspace menu"
      align="start"
      trigger={
        <button type="button" className="flex items-center gap-2.5 rounded-control px-1 py-1 text-left hover:bg-ink/[0.04]">
          <span
            aria-hidden
            className="grid size-7 shrink-0 place-items-center rounded-control bg-primary text-sm font-semibold text-primary-foreground"
          >
            {initial(name)}
          </span>
          <span className="flex-1 truncate font-semibold text-ink">{name}</span>
          <ChevronsUpDown aria-hidden className="size-4 text-ink-faint" />
        </button>
      }
      items={[
        { label: 'Settings', onSelect: () => void navigate(`/w/${id}/settings`) },
        {
          label: `Light${theme === 'light' ? ' ✓' : ''}`,
          separated: true,
          onSelect: () => {
            pick('light');
          },
        },
        {
          label: `Dark${theme === 'dark' ? ' ✓' : ''}`,
          onSelect: () => {
            pick('dark');
          },
        },
        {
          label: `Same as the device${theme === 'system' ? ' ✓' : ''}`,
          onSelect: () => {
            pick('system');
          },
        },
        { label: 'Sign out', separated: true, onSelect: onSignOut },
      ]}
    />
  );
}

/** The first letter of the workspace's name, for its tile. */
function initial(name: string): string {
  return (name.trim()[0] ?? 'W').toUpperCase();
}

function Frame(): ReactElement {
  const { id, meta, settings, access } = useWorkspace();
  const { end } = useSession();
  const navigate = useNavigate();
  const nav = useNav();
  const [finding, setFinding] = useState(false);
  const [menu, setMenu] = useState(false);
  useCommandShortcut(setFinding);
  const creatable = meta.objects().filter((o) => access.canCreate.includes(o.props.key));
  const commands = useMemo<CommandMenuItem[]>(() => {
    const go = nav.flatMap((g) =>
      g.items.map((i) => ({ id: `go:${i.to}`, label: i.label, group: 'Go to', run: () => void navigate(i.to) })),
    );
    const create = meta
      .objects()
      .filter((o) => access.canCreate.includes(o.props.key))
      .map((o) => ({
        id: `new:${o.props.key}`,
        label: `New ${o.props.labelSingular.toLowerCase()}`,
        group: 'Create',
        keywords: ['add', 'create'],
        run: () => void navigate(`/w/${id}/o/${o.props.key}?new=1`),
      }));
    const account = [{ id: 'sign-out', label: 'Sign out', group: 'Account', run: () => void end().then(() => navigate('/sign-in')) }];
    return [...go, ...create, ...account];
  }, [nav, meta, access, id, navigate, end]);

  const links = (onPick?: () => void): ReactElement => (
    <nav aria-label="Workspace" className="flex flex-col gap-4">
      {nav.map((g) =>
        g.items.length === 0 ? null : (
          <div key={g.group}>
            {g.group !== '' ? <p className="px-2 pb-1.5 text-xs font-medium text-ink-faint">{g.group}</p> : null}
            <ul className="flex flex-col gap-px">
              {g.items.map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    end={i.end === true}
                    {...(onPick !== undefined ? { onClick: onPick } : {})}
                    className={({ isActive }) =>
                      `flex h-8 items-center gap-2.5 rounded-control px-2 transition-colors ${isActive ? 'bg-ink/[0.06] font-medium text-ink [&>svg]:text-ink' : 'text-ink-muted hover:bg-ink/[0.04] hover:text-ink'}`
                    }
                  >
                    <i.icon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
                    <span className="flex-1 truncate">{i.label}</span>
                    {i.object !== undefined ? <RecordCount object={i.object} /> : null}
                    {i.tasks === true ? <TaskCount /> : null}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ),
      )}
    </nav>
  );

  return (
    <div className="flex h-dvh bg-paper text-ink">
      <aside className="hidden w-60 shrink-0 flex-col gap-5 overflow-y-auto border-r border-rule bg-ground px-3 py-3 md:flex">
        <WorkspaceMenu name={settings.name} onSignOut={() => void end().then(() => navigate('/sign-in'))} />
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => {
              setFinding(true);
            }}
            className="flex h-8 flex-1 items-center gap-2 rounded-control border border-rule bg-paper px-2 text-ink-muted transition-colors hover:border-rule-strong hover:text-ink"
          >
            <Search className="size-4" aria-hidden strokeWidth={1.75} />
            <span className="flex-1 text-left">Find</span>
            <Kbd>Ctrl K</Kbd>
          </button>
          {creatable.length > 0 ? (
            <ActionMenu
              label="Create"
              align="start"
              trigger={
                <Button variant="outline" size="icon" className="bg-paper">
                  <Plus aria-hidden />
                </Button>
              }
              items={creatable.map((o) => ({
                label: `New ${o.props.labelSingular.toLowerCase()}`,
                onSelect: () => void navigate(`/w/${id}/o/${o.props.key}?new=1`),
              }))}
            />
          ) : null}
        </div>
        {links()}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-paper">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-rule px-3 md:hidden">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Open navigation"
            onClick={() => {
              setMenu(true);
            }}
          >
            <MenuIcon aria-hidden />
          </Button>
          <p className="flex-1 truncate font-semibold">{settings.name}</p>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Find"
            onClick={() => {
              setFinding(true);
            }}
          >
            <Search aria-hidden />
          </Button>
        </div>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto" data-metadata-version={meta.version}>
          <Outlet />
        </main>
      </div>
      <CommandMenu open={finding} onOpenChange={setFinding} commands={commands} />
      <SimpleDialog open={menu} onOpenChange={setMenu} title={settings.name}>
        {links(() => {
          setMenu(false);
        })}
      </SimpleDialog>
    </div>
  );
}

/** The workspace's start page: what is kept here, what waits on you, what ran lately. */
export function WorkspaceHome(): ReactElement {
  const { id, meta, can, settings } = useWorkspace();
  const { api } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.me() });
  const objects = meta.objects();
  const base = `/w/${id}`;
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: settings.timeZone }).format(now));
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = me.data?.user.displayName.split(/\s+/)[0];
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-8 py-10">
      <div>
        <p className="text-sm text-ink-muted">
          {settings.name} ·{' '}
          {new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: settings.timeZone }).format(now)}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">
          {greeting}
          {first !== undefined ? `, ${first}` : ''}
        </h1>
      </div>
      {objects.length === 0 ? (
        can('manageMetadata') ? (
          <div className="flex flex-col gap-3">
            <p className="text-ink-muted">Nothing is kept here yet. Start by deciding what this workspace keeps.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <StartPath
                to={`${base}/compose`}
                icon={Sparkles}
                title="Describe your business"
                text="Say what you do and how work moves. You get a design to change, tested before anything is built."
                main
              />
              <StartPath
                to={`${base}/builder`}
                icon={Shapes}
                title="Add an object yourself"
                text="Objects are the kinds of things you keep: customers, orders, properties, anything."
              />
            </div>
          </div>
        ) : (
          <p className="text-ink-muted">Ask someone who manages the workspace to add an object, or to install a module.</p>
        )
      ) : (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <section aria-label="Records" className="flex flex-col gap-3">
            <h2 className="text-sm font-medium text-ink-muted">Records</h2>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {objects.map((o) => (
                <li key={o.id}>
                  <ObjectTile
                    to={`${base}/o/${o.props.key}`}
                    objectKey={o.props.key}
                    label={o.props.labelPlural}
                    description={o.props.description}
                  />
                </li>
              ))}
            </ul>
          </section>
          <div className="flex flex-col gap-8">
            <WaitingOnYou base={base} />
            <RecentRuns base={base} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Approvals and forms that wait on you, newest first. */
function WaitingOnYou({ base }: { base: string }): ReactElement {
  const tasks = useRead<{ id: string; title: string; status: string; kind: string }[]>('workflows.tasks');
  const open = (tasks.data ?? []).filter((t) => t.status === 'open').slice(0, 5);
  return (
    <section aria-label="Waiting on you" className="flex flex-col gap-3">
      <h2 className="flex items-center justify-between text-sm font-medium text-ink-muted">
        Waiting on you
        <NavLink to={`${base}/inbox`} className="font-normal text-thread hover:underline">
          Inbox
        </NavLink>
      </h2>
      {open.length === 0 ? (
        <p className="rounded-xl border border-dashed border-rule px-4 py-5 text-sm text-ink-muted">Nothing waits on you.</p>
      ) : (
        <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-surface">
          {open.map((t) => (
            <li key={t.id}>
              <NavLink to={`${base}/inbox`} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-sunken/60">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-attention" />
                <span className="flex-1 truncate text-ink">{t.title}</span>
                <span className="text-xs text-ink-faint">{t.kind === 'approval' ? 'Approval' : 'Form'}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const RUN_DOT = {
  running: 'bg-thread',
  waiting: 'bg-attention',
  completed: 'bg-settled',
  failed: 'bg-refused',
  cancelled: 'bg-ink-faint',
} as const;

/** The last few workflow runs and how they ended. */
function RecentRuns({ base }: { base: string }): ReactElement {
  const { meta, settings } = useWorkspace();
  const runs = useRead<{ id: string; workflow: string; status: keyof typeof RUN_DOT; startedAt: string }[]>('workflows.runs', { limit: 5 });
  const nameOf = (id: string): string => {
    const n = meta.component(id)?.props['name'];
    return typeof n === 'string' ? n : id.replace(/^workflow:/, '');
  };
  const when = (at: string): string =>
    new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      day: 'numeric',
      month: 'short',
      timeZone: settings.timeZone,
    }).format(new Date(at));
  const rows = runs.data ?? [];
  return (
    <section aria-label="Recent workflow runs" className="flex flex-col gap-3">
      <h2 className="flex items-center justify-between text-sm font-medium text-ink-muted">
        Recent workflow runs
        <NavLink to={`${base}/runs`} className="font-normal text-thread hover:underline">
          All runs
        </NavLink>
      </h2>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-rule px-4 py-5 text-sm text-ink-muted">No workflow has run yet.</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 text-sm">
              <span aria-hidden className={`size-2 shrink-0 rounded-full ${RUN_DOT[r.status]}`} />
              <span className="flex-1 truncate text-ink">{nameOf(r.workflow)}</span>
              <span className="ew-figures text-xs text-ink-faint">{when(r.startedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One kind of record: its name, how many there are, and what it is for. */
function ObjectTile({
  to,
  objectKey,
  label,
  description,
}: {
  to: string;
  objectKey: string;
  label: string;
  description?: string | undefined;
}): ReactElement {
  const count = useRead<{ total: number }>('records.count', { object: objectKey });
  return (
    <NavLink
      to={to}
      className="group flex h-full flex-col gap-4 rounded-sheet border border-rule bg-surface p-4 transition-colors hover:border-rule-strong hover:bg-sunken/40"
    >
      <span className="flex items-center justify-between">
        <span
          aria-hidden
          className="grid size-8 place-items-center rounded-control border border-rule bg-paper text-ink-muted group-hover:text-ink"
        >
          <Table2 className="size-4" strokeWidth={1.75} />
        </span>
        <span className="ew-figures text-xl font-semibold tracking-tight text-ink">
          {count.data ? count.data.total.toLocaleString() : ''}
        </span>
      </span>
      <span>
        <span className="block font-medium text-ink">{label}</span>
        {description !== undefined ? <span className="mt-0.5 block truncate text-sm text-ink-muted">{description}</span> : null}
      </span>
    </NavLink>
  );
}

function StartPath({
  to,
  icon: Icon,
  title,
  text,
  main,
}: {
  to: string;
  icon: LucideIcon;
  title: string;
  text: string;
  main?: boolean;
}): ReactElement {
  return (
    <NavLink
      to={to}
      className={`flex flex-col gap-4 rounded-sheet border p-5 transition-colors ${main === true ? 'border-ink/15 bg-surface shadow-sheet hover:border-ink/30' : 'border-rule bg-surface hover:border-rule-strong'}`}
    >
      <span
        aria-hidden
        className={`grid size-9 place-items-center rounded-control ${main === true ? 'bg-primary text-primary-foreground' : 'border border-rule bg-paper text-ink-muted'}`}
      >
        <Icon className="size-4.5" strokeWidth={1.75} />
      </span>
      <span>
        <span className="block font-semibold text-ink">{title}</span>
        <span className="mt-1 block text-sm text-ink-muted">{text}</span>
      </span>
    </NavLink>
  );
}
