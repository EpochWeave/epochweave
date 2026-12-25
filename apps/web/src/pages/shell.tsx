import {
  ActionMenu,
  Button,
  FormField,
  Input,
  type CommandMenuItem,
  CommandMenu,
  Hint,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
  useCommandShortcut,
} from '@ew/ui/components';
import { useQuery } from '@tanstack/react-query';
import { Menu as MenuIcon, Search, Shapes, Sparkles, ArrowRight, FlaskConical, type LucideIcon } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import { ApiError } from '../api/client';
import { useSession } from '../app/session';
import { ErrorNote, Loading } from '../app/ui';
import { EditBar } from '../app/edit-bar';
import { EditModeProvider, useEditMode } from '../app/edit-mode';
import { WorkspaceProvider, useRead, useWorkspace } from '../app/workspace';
import { initials } from '../domain/layout';
import { navigationElements, type NavEntry } from '../domain/navigation';
import { IconByName } from '../app/icons';
import { Mark } from '../app/mark';
import { NavEditor, NavList, RailEntries, useNavEntries } from './nav';
import { AnnouncementBanners, ClosingBanner } from './banners';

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
  return first ? <Navigate to={`/w/${first.tenantId}`} replace /> : <FirstWorkspace />;
}

/** Someone with an account and no workspace (signed on for the first time, or removed from all). */
function FirstWorkspace(): ReactElement {
  const { api } = useSession();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async (e: { preventDefault: () => void }): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const m = await api.createWorkspace(name);
      void navigate(`/w/${m.tenantId}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <main className="grid min-h-dvh place-items-center bg-paper px-5">
      <form className="flex w-full max-w-sm flex-col gap-4" onSubmit={(e) => void submit(e)}>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Create your workspace</h1>
          <p className="mt-1.5 text-ink-muted">You are not in a workspace yet. Make one, or open an invitation someone sent you.</p>
        </div>
        <FormField label="Workspace name" hint="Usually your organization. You can change it later.">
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
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <Button type="submit" disabled={busy || name.trim() === ''}>
          {busy ? 'Creating' : 'Create workspace'}
        </Button>
      </form>
    </main>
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
        error instanceof ApiError && error.code === 'WORKSPACE_SUSPENDED' ? (
          <Suspended message={error.message} />
        ) : error !== undefined ? (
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

/** A workspace EpochWeave suspended (ADR 0031): what happened and who to ask, nothing else. */
function Suspended({ message }: { message: string }): ReactElement {
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div role="alert" className="flex max-w-[52ch] flex-col gap-3 rounded-xl border border-hairline bg-surface p-6">
        <h1 className="text-lg font-semibold text-ink">This workspace is suspended</h1>
        <p className="text-sm text-ink">{message}</p>
        <Link to="/" className="text-sm text-ink-muted underline hover:text-ink">
          Go to your other workspaces
        </Link>
      </div>
    </div>
  );
}

/** Your tile, opening the menu: your profile, finding, the builder, settings, the sidebar, signing out. */
function WorkspaceMenu({ name, onSignOut, onFind }: { name: string; onSignOut: () => void; onFind: () => void }): ReactElement {
  const { id, can, meta } = useWorkspace();
  const edit = useEditMode();
  const navigate = useNavigate();
  const { api } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.me() });
  const person = me.data?.user.displayName ?? name;
  // Publishers reach Publishing from here; nobody else sees it. Review is in the operator console.
  const registry = useQuery({ queryKey: ['registry-me'], queryFn: () => api.registryMe(), retry: false });
  const publishes = registry.data !== undefined && registry.data.publishers.length > 0;
  return (
    <ActionMenu
      label="Workspace menu"
      align="start"
      trigger={
        <button
          type="button"
          aria-label={`${name}: workspace menu`}
          className="grid size-8 place-items-center rounded-full bg-night-raised text-xs font-semibold text-night-ink ring-brand/60 hover:ring-2"
        >
          {initials(person) || 'W'}
        </button>
      }
      items={[
        { label: `${person}, ${name}`, disabled: true, onSelect: () => undefined },
        { label: 'Your profile', separated: true, onSelect: () => void navigate(`/w/${id}/profile`) },
        ...(publishes ? [{ label: 'Publishing', onSelect: () => void navigate(`/w/${id}/publishing`) }] : []),
        { label: 'Find (Ctrl K)', onSelect: onFind },
        ...(can('manageMetadata') ? [{ label: 'Builder', onSelect: () => void navigate(`/w/${id}/builder`) }] : []),
        { label: 'Settings', onSelect: () => void navigate(`/w/${id}/settings`) },
        ...(can('manageViews')
          ? [
              {
                label: 'Edit sidebar',
                onSelect: () => {
                  edit.start({ kind: 'navigation', elements: navigationElements(meta) });
                },
              },
            ]
          : []),
        { label: 'Sign out', separated: true, onSelect: onSignOut },
      ]}
    />
  );
}

function Frame(): ReactElement {
  return (
    <EditModeProvider>
      <FrameInside />
    </EditModeProvider>
  );
}

function FrameInside(): ReactElement {
  const { id, meta, settings, access, can } = useWorkspace();
  const logo = useRead<{ logo: string | null }>('workspace.logo').data?.logo ?? null;
  const { end } = useSession();
  const edit = useEditMode();
  const navigate = useNavigate();
  const entries = useNavEntries();
  const [finding, setFinding] = useState(false);
  const [menu, setMenu] = useState(false);
  useCommandShortcut(setFinding);
  const base = `/w/${id}`;
  const creatable = meta.objects().filter((o) => access.canCreate.includes(o.props.key));
  const signOut = useCallback((): void => void end().then(() => navigate('/sign-in')), [end, navigate]);
  const commands = useMemo<CommandMenuItem[]>(() => {
    const flat = entries.flatMap((e) => (e.kind === 'folder' ? e.children : [e])).filter((e) => e.to !== undefined && e.external !== true);
    const go = flat.map((e) => ({ id: `go:${e.id}`, label: e.label, group: 'Go to', run: () => void navigate(`${base}${e.to ?? ''}`) }));
    const fixed = [
      ...(can('manageMetadata')
        ? [
            { id: 'go:builder', label: 'Builder', group: 'Go to', run: () => void navigate(`${base}/builder`) },
            { id: 'go:compose', label: 'Build with AI', group: 'Go to', run: () => void navigate(`${base}/compose`) },
          ]
        : []),
      { id: 'go:settings', label: 'Settings', group: 'Go to', run: () => void navigate(`${base}/settings`) },
    ];
    const create = creatable.map((o) => ({
      id: `new:${o.props.key}`,
      label: `New ${o.props.labelSingular.toLowerCase()}`,
      group: 'Create',
      keywords: ['add', 'create'],
      run: () => void navigate(`${base}/o/${o.props.key}?new=1`),
    }));
    const editing = can('manageViews')
      ? [
          {
            id: 'edit:sidebar',
            label: 'Edit sidebar',
            group: 'Edit',
            keywords: ['navigation', 'menu', 'order'],
            run: () => {
              edit.start({ kind: 'navigation', elements: navigationElements(meta) });
            },
          },
        ]
      : [];
    const account = [{ id: 'sign-out', label: 'Sign out', group: 'Account', run: signOut }];
    return [...go, ...fixed, ...create, ...editing, ...account];
  }, [entries, creatable, base, navigate, can, edit, meta, signOut]);

  // The tooltip trigger joins class names, so the active look is worked out here, not by NavLink.
  const loc = useLocation();
  const at = (path: string): boolean => loc.pathname.startsWith(`${base}${path}`);
  const railButton =
    'grid size-10 place-items-center rounded-[11px] text-night-muted transition-colors hover:bg-night-raised hover:text-white';
  // A custom screen (a till) fills the window with its own bar; the app's frame steps aside.
  if (loc.pathname.startsWith(`${base}/s/`))
    return (
      <div className="flex h-dvh flex-col bg-ground text-ink">
        <Outlet />
        <CommandMenu open={finding} onOpenChange={setFinding} commands={commands} />
      </div>
    );
  return (
    <div className="flex h-dvh flex-col bg-ground text-ink print:h-auto print:bg-white">
      <EditBar />
      <div className="flex min-h-0 flex-1 print:block">
        {edit.target !== undefined ? (
          <aside className="hidden shrink-0 md:block print:hidden">
            <NavEditor />
          </aside>
        ) : (
          <aside className="hidden w-16 shrink-0 flex-col items-center gap-1.5 overflow-y-auto bg-night py-3.5 md:flex print:hidden">
            <NavLink to={base} aria-label={`${settings.name} home`} className="mb-4 grid size-10 place-items-center">
              {logo ? <img src={logo} alt="" className="size-[30px] rounded-[6px] object-contain" /> : <Mark className="size-[30px]" />}
            </NavLink>
            <RailEntries base={base} />
            <span className="flex-1" />
            {can('manageMetadata') ? (
              <>
                <Hint content="Build with AI" side="right">
                  <Link
                    to={`${base}/compose`}
                    aria-label="Build with AI"
                    className={cn(railButton, at('/compose') ? 'bg-brand text-brand-ink' : 'text-brand')}
                  >
                    <Sparkles aria-hidden className="size-[1.15rem]" strokeWidth={1.8} />
                  </Link>
                </Hint>
              </>
            ) : null}
            <div className="mt-1.5">
              <WorkspaceMenu
                name={settings.name}
                onSignOut={signOut}
                onFind={() => {
                  setFinding(true);
                }}
              />
            </div>
          </aside>
        )}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden md:p-3 print:block print:overflow-visible print:p-0">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-rule bg-paper px-3 md:hidden print:hidden">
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
            {logo ? <img src={logo} alt="" className="size-6 rounded object-contain" /> : <Mark className="size-6" />}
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
          <main
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-paper md:rounded-sheet md:shadow-sheet print:block print:overflow-visible print:shadow-none"
            data-metadata-version={meta.version}
          >
            <AnnouncementBanners />
            <ClosingBanner />
            <SandboxBanner />
            <Outlet />
          </main>
        </div>
      </div>
      <CommandMenu open={finding} onOpenChange={setFinding} commands={commands} />
      <Sheet open={menu} onOpenChange={setMenu}>
        <SheetContent side="left" className="w-72 gap-0 p-0">
          <SheetHeader className="border-b border-rule">
            <SheetTitle className="flex items-center gap-2">
              <Mark className="size-6" />
              {settings.name}
            </SheetTitle>
          </SheetHeader>
          <div className="flex flex-col gap-4 overflow-y-auto p-3">
            <NavList
              base={base}
              onPick={() => {
                setMenu(false);
              }}
            />
            <div className="border-t border-rule pt-3">
              <NavList
                base={base}
                onPick={() => {
                  setMenu(false);
                }}
                fixed
              />
            </div>
          </div>
        </SheetContent>
      </Sheet>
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
  // What the sidebar shows, in its order, without folders: the objects and screens people use.
  const shelf = useNavEntries()
    .flatMap((e) => (e.kind === 'folder' ? e.children : [e]))
    .filter((e) => !e.hidden && (e.kind === 'object' || e.kind === 'screen'));
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: settings.timeZone }).format(now));
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = me.data?.user.displayName.split(/\s+/)[0];
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-8 py-10">
      <div>
        <p className="text-sm text-ink-muted">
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
            {/* One ledger, in the sidebar's order: hairlines between entries rather than a card each. */}
            <ul className="grid gap-px overflow-hidden rounded-sheet border border-rule bg-rule sm:grid-cols-2">
              {shelf.map((e) => (
                <li key={e.id} className="bg-paper">
                  <ObjectTile entry={e} base={base} />
                </li>
              ))}
              {shelf.length % 2 === 1 ? <li aria-hidden className="hidden bg-paper sm:block" /> : null}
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
function ObjectTile({ entry, base }: { entry: NavEntry; base: string }): ReactElement {
  const { meta } = useWorkspace();
  const objectKey = entry.kind === 'object' ? entry.object : undefined;
  const description = objectKey !== undefined ? meta.object(objectKey)?.props.description : undefined;
  const count = useRead<{ total: number }>('records.count', { object: objectKey ?? '' }, { enabled: objectKey !== undefined });
  return (
    <Link
      to={`${base}${entry.to ?? ''}`}
      className="group flex h-full items-center gap-3 px-4 py-3.5 transition-colors hover:bg-sunken focus-visible:relative focus-visible:z-10"
    >
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-lg bg-sunken text-ink-muted group-hover:bg-brand-soft group-hover:text-brand-ink"
      >
        <IconByName name={entry.icon} className="size-[1.1rem]" strokeWidth={1.8} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">{entry.label}</span>
        {description !== undefined ? <span className="block truncate text-sm text-ink-muted">{description}</span> : null}
        {entry.kind === 'screen' ? <span className="block truncate text-sm text-ink-muted">Screen</span> : null}
      </span>
      {objectKey !== undefined ? (
        <span className="ew-figures text-xl font-semibold tracking-tight text-ink">
          {count.data ? count.data.total.toLocaleString() : ''}
        </span>
      ) : (
        <ArrowRight aria-hidden className="size-4 text-ink-faint group-hover:text-ink" />
      )}
    </Link>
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

/** In a sandbox, every page says so, and how to get back (ADR 0029). */
function SandboxBanner(): ReactElement | null {
  const current = useRead<{ sandbox: { sourceId: string; sourceName: string } | null }>('sandboxes.current');
  const s = current.data?.sandbox;
  if (!s) return null;
  return (
    <div
      role="note"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-attention/30 bg-attention-soft px-5 py-2 text-[13px] text-ink"
    >
      <FlaskConical aria-hidden className="size-4 shrink-0 text-attention" />
      <span className="flex-1">Sandbox of {s.sourceName}. Changes stay here until promoted, and outside services are not called.</span>
      <Link className="font-medium text-ink underline" to={`/w/${s.sourceId}`}>
        Back to {s.sourceName}
      </Link>
    </div>
  );
}
