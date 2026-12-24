import { Button, type CommandMenuItem, CommandMenu, Kbd, SimpleDialog, useCommandShortcut } from '@ew/ui/components';
import { useQuery } from '@tanstack/react-query';
import { Inbox, Menu as MenuIcon, Search, Settings, Shapes, Sparkles, Table2, Workflow, type LucideIcon } from 'lucide-react';
import { useMemo, useState, type ReactElement } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import { useSession } from '../app/session';
import { ErrorNote, Loading } from '../app/ui';
import { WorkspaceProvider, useWorkspace } from '../app/workspace';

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
            <p className="px-2 pb-1 text-xs font-medium text-ink-faint">{g.group}</p>
            <ul className="flex flex-col gap-px">
              {g.items.map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    {...(onPick !== undefined ? { onClick: onPick } : {})}
                    className={({ isActive }) =>
                      `flex h-8 items-center gap-2.5 rounded-control px-2 transition-colors ${isActive ? 'bg-surface font-medium text-ink shadow-sheet [&>svg]:text-thread' : 'text-ink-muted hover:bg-surface/60 hover:text-ink'}`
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
    <div className="flex h-dvh bg-ground text-ink md:p-2 md:pl-0">
      <aside className="hidden w-60 shrink-0 flex-col gap-4 overflow-y-auto px-3 py-2 md:flex">
        <div className="flex items-center gap-2.5 px-1 py-1.5">
          <span
            aria-hidden
            className="grid size-7 shrink-0 place-items-center rounded-control bg-thread text-sm font-semibold text-thread-ink"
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
          className="flex h-8 items-center gap-2 rounded-control bg-surface/70 px-2 text-ink-muted shadow-sheet hover:bg-surface hover:text-ink"
        >
          <Search className="size-4" aria-hidden strokeWidth={1.75} />
          <span className="flex-1 text-left">Find</span>
          <Kbd>Ctrl K</Kbd>
        </button>
        {links()}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-paper md:rounded-sheet md:shadow-sheet">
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
        <h1 className="text-2xl font-semibold tracking-tight">{settings.name}</h1>
        <p className="mt-1 text-ink-muted">
          {objects.length === 0
            ? 'Nothing is kept here yet. Start by deciding what this workspace keeps.'
            : 'What this workspace keeps. Open one to see its records.'}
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
        <ul className="divide-y divide-rule overflow-hidden rounded-sheet border border-rule bg-surface">
          {objects.map((o) => (
            <li key={o.id}>
              <NavLink to={`${base}/o/${o.props.key}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken">
                <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-control bg-thread-soft text-thread">
                  <Table2 className="size-4" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-ink">{o.props.labelPlural}</span>
                  {o.props.description !== undefined ? (
                    <span className="block truncate text-sm text-ink-muted">{o.props.description}</span>
                  ) : null}
                </span>
              </NavLink>
            </li>
          ))}
        </ul>
      )}
    </div>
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
      className={`flex flex-col gap-3 rounded-sheet border p-5 transition-colors ${main === true ? 'border-thread/30 bg-thread-soft hover:border-thread/60' : 'border-rule bg-surface hover:border-rule-strong'}`}
    >
      <span
        aria-hidden
        className={`grid size-9 place-items-center rounded-control ${main === true ? 'bg-thread text-thread-ink' : 'bg-sunken text-ink-muted'}`}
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
