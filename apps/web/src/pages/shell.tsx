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
  SimpleDialog,
  SheetHeader,
  SheetTitle,
  cn,
  useCommandShortcut,
} from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Menu as MenuIcon, Search, Sparkles, FlaskConical } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import { ApiError } from '../api/client';
import { useSession } from '../app/session';
import { ErrorNote, Loading } from '../app/ui';
import { EditBar } from '../app/edit-bar';
import { EditModeProvider, useEditMode } from '../app/edit-mode';
import { WorkspaceProvider, useRead, useWorkspace } from '../app/workspace';
import { initials } from '../domain/layout';
import { navigationElements } from '../domain/navigation';
import { Mark } from '../app/mark';
import { NavEditor, NavList, RailEntries, useNavEntries } from './nav';
import { AnnouncementBanners, ClosingBanner, SampleDataBanner } from './banners';
import { changesSetup, seesSettings } from '../domain/setup';
import { AssistantPanel } from './assistant/panel';
import { NotificationBell } from './notifications';
import { StartSetupCard, lastWorkspace, useRememberWorkspace } from './start';

/** "/" goes to the workspace you used last on this device, else your first. */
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
  const last = lastWorkspace();
  const first = me.data.workspaces.find((w) => w.tenantId === last) ?? me.data.workspaces[0];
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
  useRememberWorkspace(workspaceId);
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
  // Each client has a workspace of its own: whoever owns a workspace moves between theirs and
  // makes new ones from here (ADR 0043). Clients, who own none, see only their own workspace.
  const others = (me.data?.workspaces ?? []).filter((w) => w.tenantId !== id);
  const ownsOne = (me.data?.workspaces ?? []).some((w) => w.role === 'owner');
  const [making, setMaking] = useState(false);
  return (
    <>
      <ActionMenu
        label="Workspace menu"
        align="start"
        trigger={
          <button
            type="button"
            aria-label={`${name}: workspace menu`}
            className="touch grid size-8 place-items-center rounded-full bg-night-raised text-xs font-semibold text-night-ink ring-brand/60 hover:ring-2"
          >
            {initials(person) || 'W'}
          </button>
        }
        items={[
          { label: `${person}, ${name}`, disabled: true, onSelect: () => undefined },
          { label: 'Your profile', separated: true, onSelect: () => void navigate(`/w/${id}/profile`) },
          ...(publishes ? [{ label: 'Publishing', onSelect: () => void navigate(`/w/${id}/publishing`) }] : []),
          { label: 'Find (Ctrl K)', onSelect: onFind },
          ...(can('manageMetadata')
            ? [
                { label: 'Build with AI', onSelect: () => void navigate(`/w/${id}/compose`) },
                { label: 'Builder', onSelect: () => void navigate(`/w/${id}/builder`) },
              ]
            : []),
          ...(seesSettings(can) ? [{ label: 'Settings', onSelect: () => void navigate(`/w/${id}/settings`) }] : []),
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
          ...others.map((w, i) => ({
            label: `Open ${w.workspaceName}`,
            separated: i === 0,
            onSelect: () => void navigate(`/w/${w.tenantId}`),
          })),
          ...(ownsOne
            ? [
                {
                  label: 'New workspace',
                  separated: others.length === 0,
                  onSelect: () => {
                    setMaking(true);
                  },
                },
              ]
            : []),
          { label: 'Sign out', separated: true, onSelect: onSignOut },
        ]}
      />
      {making ? (
        <NewWorkspaceDialog
          onClose={() => {
            setMaking(false);
          }}
        />
      ) : null}
    </>
  );
}

/** Make another workspace, such as one for a new client, and open it. */
function NewWorkspaceDialog({ onClose }: { onClose: () => void }): ReactElement {
  const { api } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const create = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      const m = await api.createWorkspace(name.trim());
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      onClose();
      void navigate(`/w/${m.tenantId}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="New workspace"
      description="A separate workspace with its own records, members and setup, such as one for a client. You are its owner."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || name.trim() === ''} onClick={() => void create()}>
            {busy ? 'Creating' : 'Create workspace'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <FormField label="Workspace name" hint="Usually the client's business name. You can change it later.">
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
      </div>
    </SimpleDialog>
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
  // The address the phone's menu was opened at: going anywhere closes it.
  const [menuAt, setMenuAt] = useState<string>();
  const [asking, setAsking] = useState(false);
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
      ...(seesSettings(can)
        ? [{ id: 'go:settings', label: 'Settings', group: 'Go to', run: () => void navigate(`${base}/settings`) }]
        : []),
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

  const loc = useLocation();
  const menu = menuAt === loc.key;
  const setMenu = (open: boolean): void => {
    setMenuAt(open ? loc.key : undefined);
  };
  const railButton =
    'grid size-10 place-items-center rounded-[11px] text-night-muted transition-colors hover:bg-night-raised hover:text-white';
  // A custom screen (a till) and onboarding fill the window with their own bar; the frame steps aside.
  if (loc.pathname.startsWith(`${base}/s/`) || loc.pathname.startsWith(`${base}/setup`))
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
        {/* Edit mode opens the sidebar for editing too, for people who may change it. */}
        {edit.target !== undefined && can('manageViews') ? (
          <aside className="hidden shrink-0 md:block print:hidden">
            <NavEditor />
          </aside>
        ) : (
          <aside className="hidden w-16 shrink-0 flex-col items-center gap-1.5 overflow-y-auto bg-night py-3.5 md:flex print:hidden">
            <NavLink to={base} end aria-label={`${settings.name}: start page`} className="mb-4 grid size-10 place-items-center">
              {logo ? <img src={logo} alt="" className="size-[30px] rounded-[6px] object-contain" /> : <Mark className="size-[30px]" />}
            </NavLink>
            <RailEntries base={base} />
            <span className="flex-1" />
            {changesSetup(can) ? (
              <Hint content="Assistant" side="right">
                <button
                  type="button"
                  aria-label="Assistant"
                  aria-expanded={asking}
                  className={cn(railButton, asking ? 'bg-brand text-brand-ink' : 'text-brand')}
                  onClick={() => {
                    setAsking(true);
                  }}
                >
                  <Sparkles aria-hidden className="size-[1.15rem]" strokeWidth={1.8} />
                </button>
              </Hint>
            ) : null}
            <NotificationBell />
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
            {changesSetup(can) ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Assistant"
                onClick={() => {
                  setAsking(true);
                }}
              >
                <Sparkles aria-hidden />
              </Button>
            ) : null}
          </div>
          <main
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-paper md:rounded-sheet md:shadow-sheet print:block print:overflow-visible print:shadow-none"
            data-metadata-version={meta.version}
          >
            <AnnouncementBanners />
            <ClosingBanner />
            <SandboxBanner />
            <SampleDataBanner />
            <StartSetupCard />
            <Outlet />
          </main>
        </div>
      </div>
      <CommandMenu open={finding} onOpenChange={setFinding} commands={commands} />
      <AssistantPanel open={asking} onOpenChange={setAsking} />
      <Sheet open={menu} onOpenChange={setMenu}>
        <SheetContent side="left" className="w-72 gap-0 p-0">
          <SheetHeader className="border-b border-rule">
            <SheetTitle className="flex items-center gap-2 pr-10">
              <Mark className="size-6" />
              {settings.name}
            </SheetTitle>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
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
          <div className="flex items-center justify-between bg-night px-4 py-2">
            <WorkspaceMenu
              name={settings.name}
              onSignOut={signOut}
              onFind={() => {
                setMenu(false);
                setFinding(true);
              }}
            />
            <NotificationBell />
          </div>
        </SheetContent>
      </Sheet>
    </div>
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
