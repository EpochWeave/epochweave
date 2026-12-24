import { Button, type CommandMenuItem, CommandMenu, Kbd, SimpleDialog, useCommandShortcut } from '@ew/ui/components';
import { useQuery } from '@tanstack/react-query';
import { Inbox, Menu as MenuIcon, Search, Settings, Shapes, Sparkles, Table2, Workflow, type LucideIcon } from 'lucide-react';
import { useMemo, useState, type ReactElement } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import { useSession } from '../app/session';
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
}

function useNav(): { group: string; items: NavItem[] }[] {
  const { id, meta, can } = useWorkspace();
  const base = `/w/${id}`;
  return [
    { group: 'Records', items: meta.objects().map((o) => ({ to: `${base}/o/${o.props.key}`, label: o.props.labelPlural, icon: Table2 })) },
    {
      group: 'Work',
      items: [
        { to: `${base}/inbox`, label: 'Inbox', icon: Inbox },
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
            <p className="px-2 pb-1.5 text-xs font-medium text-ink-faint">{g.group}</p>
            <ul className="flex flex-col gap-px">
              {g.items.map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    {...(onPick !== undefined ? { onClick: onPick } : {})}
                    className={({ isActive }) =>
                      `flex h-8 items-center gap-2.5 rounded-control px-2 transition-colors ${isActive ? 'bg-ink/[0.06] font-medium text-ink [&>svg]:text-ink' : 'text-ink-muted hover:bg-ink/[0.04] hover:text-ink'}`
                    }
                  >
                    <i.icon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{i.label}</span>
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
        <div className="flex items-center gap-2.5 px-1 py-1">
          <span
            aria-hidden
            className="grid size-7 shrink-0 place-items-center rounded-control bg-primary text-sm font-semibold text-primary-foreground"
          >
            {initial(settings.name)}
          </span>
          <p className="truncate font-semibold text-ink">{settings.name}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFinding(true);
          }}
          className="flex h-8 items-center gap-2 rounded-control border border-rule bg-paper px-2 text-ink-muted transition-colors hover:border-rule-strong hover:text-ink"
        >
          <Search className="size-4" aria-hidden strokeWidth={1.75} />
          <span className="flex-1 text-left">Find</span>
          <Kbd>Ctrl K</Kbd>
        </button>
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

/** The workspace's start page: where to go next. */
export function WorkspaceHome(): ReactElement {
  const { id, meta, can, settings } = useWorkspace();
  const objects = meta.objects();
  const base = `/w/${id}`;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-6 py-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{settings.name}</h1>
        <p className="mt-1 text-ink-muted">
          {objects.length === 0 ? 'Nothing is kept here yet. Start by deciding what this workspace keeps.' : 'What this workspace keeps.'}
        </p>
      </div>
      {objects.length === 0 ? (
        can('manageMetadata') ? (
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
        ) : (
          <p className="text-ink-muted">Ask someone who manages the workspace to add an object, or to install a module.</p>
        )
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
      )}
    </div>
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
        <span className="mt-0.5 block truncate text-sm text-ink-muted">
          {description ?? (count.data?.total === 1 ? 'record' : 'records')}
        </span>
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
