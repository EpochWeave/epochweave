import { Button, type CommandMenuItem, CommandMenu, Kbd, SimpleDialog, useCommandShortcut } from '@ew/ui/components';
import { useQuery } from '@tanstack/react-query';
import { Menu as MenuIcon, Search } from 'lucide-react';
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
}

function useNav(): { group: string; items: NavItem[] }[] {
  const { id, meta, can } = useWorkspace();
  const base = `/w/${id}`;
  return [
    { group: 'Records', items: meta.objects().map((o) => ({ to: `${base}/o/${o.props.key}`, label: o.props.labelPlural })) },
    {
      group: 'Work',
      items: [
        { to: `${base}/inbox`, label: 'Inbox' },
        { to: `${base}/runs`, label: 'Workflow runs' },
      ],
    },
    {
      group: 'Workspace',
      items: [
        ...(can('manageMetadata')
          ? [
              { to: `${base}/builder`, label: 'Builder' },
              { to: `${base}/compose`, label: 'Build with AI' },
            ]
          : []),
        { to: `${base}/settings`, label: 'Settings' },
      ],
    },
  ];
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
    <nav aria-label="Workspace" className="flex flex-col gap-5">
      {nav.map((g) =>
        g.items.length === 0 ? null : (
          <div key={g.group}>
            <p className="px-2 pb-1 text-xs text-ink-faint">{g.group}</p>
            <ul>
              {g.items.map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    {...(onPick !== undefined ? { onClick: onPick } : {})}
                    className={({ isActive }) =>
                      `relative flex h-8 items-center rounded-control px-2 ${isActive ? 'bg-thread-soft font-medium text-ink before:absolute before:inset-y-1.5 before:-left-3 before:w-0.5 before:bg-thread' : 'text-ink-muted hover:bg-sunken hover:text-ink'}`
                    }
                  >
                    {i.label}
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
    <div className="flex min-h-dvh bg-paper text-ink">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-5 overflow-y-auto border-r border-rule bg-surface px-3 py-4 md:flex">
        <p className="truncate px-2 font-semibold text-ink">
          <span aria-hidden className="mr-2 inline-block size-2 rounded-full bg-thread align-middle" />
          {settings.name}
        </p>
        <button
          type="button"
          onClick={() => {
            setFinding(true);
          }}
          className="flex h-8 items-center gap-2 rounded-control border border-rule-strong bg-paper px-2 text-ink-muted hover:text-ink"
        >
          <Search className="size-4" aria-hidden />
          <span className="flex-1 text-left">Find</span>
          <Kbd>Ctrl K</Kbd>
        </button>
        {links()}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 items-center gap-2 border-b border-rule bg-surface px-3 md:hidden">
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
        <main className="min-w-0 flex-1" data-metadata-version={meta.version}>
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
  const { id, meta, can } = useWorkspace();
  const objects = meta.objects();
  return (
    <div className="px-6 py-6">
      <h1 className="text-xl font-semibold">Start here</h1>
      {objects.length === 0 ? (
        <div className="mt-4 max-w-prose text-ink-muted">
          <p>
            This workspace has no records yet because it has no objects. Objects are the kinds of things you keep: customers, orders,
            properties, anything.
          </p>
          {can('manageMetadata') ? (
            <Button asChild className="mt-4">
              <NavLink to={`/w/${id}/builder`}>Add an object</NavLink>
            </Button>
          ) : (
            <p className="mt-2">Ask someone who manages the workspace to add one, or to install a module.</p>
          )}
        </div>
      ) : (
        <ul className="mt-4 grid max-w-3xl gap-x-8 sm:grid-cols-2">
          {objects.map((o) => (
            <li key={o.id} className="border-b border-rule py-2.5">
              <NavLink className="font-medium text-ink hover:underline" to={`/w/${id}/o/${o.props.key}`}>
                {o.props.labelPlural}
              </NavLink>
              {o.props.description !== undefined ? <p className="text-sm text-ink-muted">{o.props.description}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
