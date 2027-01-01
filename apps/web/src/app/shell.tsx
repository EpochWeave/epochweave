import {
  ActionMenu,
  Button,
  FormField,
  Input,
  type CommandMenuItem,
  Mark,
  Sheet,
  SheetContent,
  SimpleDialog,
  SheetHeader,
  SheetTitle,
  cn,
  useCommandShortcut,
  BoxSkeleton,
  TextSkeleton,
} from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronsUpDown, Menu as MenuIcon, Search, Sparkles, FlaskConical } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate, useNavigation, useParams } from 'react-router';
import { ApiError } from '../shared/api/client';
import { useSession } from '../shared/workspace/session';
import { ErrorNote } from '../shared/ui/page';
import { Finder } from './finder';
import { EditBar } from './edit-bar';
import { FrameLoading } from './frame-loading';
import { PageLoading } from './page-loading';
import { EditModeProvider, useEditMode } from '../shared/workspace/edit-mode';
import { WorkspaceProvider, useRead, useWorkspace } from '../shared/workspace/workspace';
import { initials } from '../shared/metadata/layout';
import { navigationElements } from '../features/sidebar/domain/navigation';
import { useSidebarOpen } from '../features/sidebar/sidebar-state';
import { Sidebar, useNavEntries } from '../features/sidebar/sidebar';
import { SidebarEditor } from '../features/sidebar/sidebar-editor';
import { AnnouncementBanners, ClosingBanner, SampleDataBanner } from './banners';
import { GetReadyBanner } from './get-ready';
import { changesSetup, seesSettings } from '../shared/workspace/access';
import { AssistantPanel } from '../features/assistant/panel';
import { NotificationBell } from '../features/approvals/notifications';
import { StartSetupCard, lastWorkspace, useRememberWorkspace } from '../features/start/start-page';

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
  if (!me.data) return <FrameLoading />;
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
        ) : error instanceof ApiError && error.code === 'FORBIDDEN' ? (
          <NotAMember />
        ) : error !== undefined ? (
          <div className="p-6">
            <ErrorNote error={error} />
          </div>
        ) : (
          <FrameLoading />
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

/** Someone who left, was removed, or is signed in as the wrong person. */
function NotAMember(): ReactElement {
  const { api, end } = useSession();
  const navigate = useNavigate();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.me() });
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div role="alert" className="flex max-w-[52ch] flex-col gap-3 rounded-xl border border-hairline bg-surface p-6">
        <h1 className="text-lg font-semibold text-ink">You are not in this workspace</h1>
        <p className="text-sm text-ink">
          {me.data ? `You are signed in as ${me.data.user.email}. ` : ''}If you should have access, ask someone in the workspace to invite
          you.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button asChild>
            <Link to="/">Go to your own workspace</Link>
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              void end().then(() => navigate('/sign-in'));
            }}
          >
            Sign out
          </Button>
        </div>
      </div>
    </main>
  );
}

/** You, at the bottom of the sidebar: your profile, signing out, and what is new for you beside it. */
function Account({ onSignOut, narrow }: { onSignOut: () => void; narrow: boolean }): ReactElement {
  const { id, settings } = useWorkspace();
  const navigate = useNavigate();
  const { api } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.me() });
  const person = me.data?.user.displayName ?? '';
  // Publishers reach Publishing from here; nobody else sees it. Review is in the operator console.
  const registry = useQuery({ queryKey: ['registry-me'], queryFn: () => api.registryMe(), retry: false });
  const publishes = registry.data !== undefined && registry.data.publishers.length > 0;
  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-1 border-t border-white/[0.07] py-2 text-night-ink',
        narrow ? 'flex-col-reverse px-3' : 'pl-2.5 pr-2',
      )}
    >
      <ActionMenu
        label="Your account"
        align="start"
        trigger={
          <button
            type="button"
            aria-label={`${person || 'You'}: your account`}
            className={cn(
              'touch flex items-center gap-2.5 rounded-lg text-left text-[13.5px] outline-none hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-night-accent/70',
              narrow ? 'size-10 justify-center' : 'h-10 min-w-0 flex-1 px-1.5',
            )}
          >
            <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-night-raised text-[11px] font-semibold">
              {initials(person || settings.name) || 'W'}
            </span>
            {narrow ? null : me.isLoading ? <TextSkeleton className="w-24 bg-white/10" /> : <span className="truncate">{person}</span>}
          </button>
        }
        items={[
          { label: person || settings.name, disabled: true, onSelect: () => undefined },
          { label: 'Your profile', separated: true, onSelect: () => void navigate(`/w/${id}/profile`) },
          ...(publishes ? [{ label: 'Publishing', onSelect: () => void navigate(`/w/${id}/publishing`) }] : []),
          { label: 'Sign out', separated: true, onSelect: onSignOut },
        ]}
      />
      <NotificationBell />
    </div>
  );
}

/**
 * The menu beside the workspace's name: your other workspaces, making one, and how this one is set up.
 * Each client has a workspace of its own: whoever owns a workspace moves between theirs and makes new
 * ones from here (ADR 0043). Clients, who own none, have nothing to choose and see no menu.
 */
function useWorkspaceMenu(
  name: string,
  onAct: () => void,
): { readonly button: ReactElement | undefined; readonly dialog: ReactElement | null } {
  const { id, can, meta } = useWorkspace();
  const edit = useEditMode();
  const navigate = useNavigate();
  const { api } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.me() });
  const others = (me.data?.workspaces ?? []).filter((w) => w.tenantId !== id);
  const ownsOne = (me.data?.workspaces ?? []).some((w) => w.role === 'owner');
  const [making, setMaking] = useState(false);
  const here = [
    ...(can('manageViews') && edit.target === undefined
      ? [
          {
            label: 'Edit sidebar',
            onSelect: () => {
              onAct();
              edit.start({ kind: 'navigation', elements: navigationElements(meta) });
            },
          },
        ]
      : []),
    ...(can('manageMetadata') ? [{ label: 'Build with AI', onSelect: () => void navigate(`/w/${id}/compose`) }] : []),
  ];
  const elsewhere = [
    ...others.map((w) => ({ label: `Open ${w.workspaceName}`, onSelect: () => void navigate(`/w/${w.tenantId}`) })),
    ...(ownsOne
      ? [
          {
            label: 'New workspace',
            onSelect: () => {
              onAct();
              setMaking(true);
            },
          },
        ]
      : []),
  ].map((item, i) => ({ ...item, separated: i === 0 && here.length > 0 }));
  const items = [...here, ...elsewhere];
  return {
    button:
      items.length === 0 ? undefined : (
        <ActionMenu
          label="Workspace menu"
          align="start"
          trigger={
            <button
              type="button"
              aria-label={`${name}: workspace menu`}
              className="touch grid size-8 shrink-0 place-items-center rounded-lg text-night-muted outline-none hover:bg-white/[0.06] hover:text-white focus-visible:ring-2 focus-visible:ring-night-accent/70"
            >
              <ChevronsUpDown aria-hidden className="size-4" />
            </button>
          }
          items={items}
        />
      ),
    dialog: making ? (
      <NewWorkspaceDialog
        onClose={() => {
          setMaking(false);
        }}
      />
    ) : null,
  };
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

/** The page, or the shape of the next one while its code is still on the way. */
function Page({ base }: { base: string }): ReactElement {
  const next = useNavigation().location?.pathname;
  return next !== undefined && next.startsWith(base) ? <PageLoading path={next.slice(base.length)} /> : <Outlet />;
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
  const askedLogo = useRead<{ logo: string | null }>('workspace.logo');
  const logo = askedLogo.data?.logo ?? null;
  const { end } = useSession();
  const edit = useEditMode();
  const navigate = useNavigate();
  const entries = useNavEntries();
  const [finding, setFinding] = useState(false);
  // The address the phone's menu was opened at: going anywhere closes it.
  const [menuAt, setMenuAt] = useState<string>();
  const [asking, setAsking] = useState(false);
  const sidebar = useSidebarOpen();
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
            { id: 'go:builder', label: 'Builder', group: 'Go to', run: () => void navigate(`${base}/settings/objects`) },
            { id: 'go:runs', label: 'Workflow runs', group: 'Go to', run: () => void navigate(`${base}/workflows/runs`) },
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
    const editing =
      can('manageViews') && edit.target === undefined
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
    const view = [
      {
        id: 'fold:sidebar',
        label: sidebar.open ? 'Fold the sidebar' : 'Open the sidebar',
        group: 'Edit',
        keywords: ['navigation', 'menu', 'collapse', 'expand'],
        run: sidebar.toggle,
      },
    ];
    const account = [{ id: 'sign-out', label: 'Sign out', group: 'Account', run: signOut }];
    return [...go, ...fixed, ...create, ...editing, ...view, ...account];
  }, [entries, creatable, base, navigate, can, edit, meta, signOut, sidebar.open, sidebar.toggle]);

  const shownLogo = askedLogo.isLoading ? (
    <BoxSkeleton className="size-7 rounded-[6px] bg-ink-faint/30" />
  ) : logo ? (
    <img src={logo} alt="" className="size-7 rounded-[6px] object-contain" />
  ) : (
    <Mark className="w-7" />
  );
  const workspaceMenu = useWorkspaceMenu(settings.name, () => {
    setMenuAt(undefined);
  });
  const assistant = {
    open: asking,
    show: () => {
      setMenuAt(undefined);
      setAsking(true);
    },
  };

  // A phone has no room for the page beside the sidebar being edited.
  const editingSidebar = edit.target?.kind === 'navigation';
  const loc = useLocation();
  const menu = menuAt === loc.key;
  const setMenu = (open: boolean): void => {
    setMenuAt(open ? loc.key : undefined);
  };
  // A custom screen (a till) and onboarding fill the window with their own bar; the frame steps aside.
  if (loc.pathname.startsWith(`${base}/s/`) || loc.pathname.startsWith(`${base}/setup`))
    return (
      <div className="flex h-dvh flex-col bg-ground text-ink">
        <Page base={base} />
        <Finder open={finding} onOpenChange={setFinding} commands={commands} />
      </div>
    );
  return (
    <div className="flex h-dvh flex-col bg-ground text-ink print:h-auto print:bg-white">
      <EditBar />
      <div className="flex min-h-0 flex-1 print:block">
        {editingSidebar ? (
          <aside className="w-full shrink-0 md:w-72 print:hidden">
            <SidebarEditor />
          </aside>
        ) : (
          <aside
            className={cn(
              'hidden shrink-0 flex-col bg-night transition-[width] duration-200 ease-out motion-reduce:transition-none md:flex print:hidden',
              sidebar.open ? 'w-60' : 'w-16',
            )}
          >
            <Sidebar
              name={settings.name}
              logo={shownLogo}
              switcher={workspaceMenu.button}
              account={<Account onSignOut={signOut} narrow={!sidebar.open} />}
              look={{ base, narrow: !sidebar.open }}
              onToggle={sidebar.toggle}
              onFind={() => {
                setFinding(true);
              }}
              assistant={assistant}
            />
          </aside>
        )}
        <div
          className={cn(
            'flex min-w-0 flex-1 flex-col overflow-hidden md:p-3 print:block print:overflow-visible print:p-0',
            editingSidebar && 'max-md:hidden',
          )}
        >
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-rule bg-paper px-3 md:hidden print:hidden">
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
            <span className="grid size-7 place-items-center">{shownLogo}</span>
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
          </header>
          <main
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-paper md:rounded-sheet md:shadow-sheet print:block print:overflow-visible print:shadow-none"
            data-metadata-version={meta.version}
          >
            <AnnouncementBanners />
            <ClosingBanner />
            <SandboxBanner />
            <SampleDataBanner />
            <GetReadyBanner />
            <StartSetupCard />
            <Page base={base} />
          </main>
        </div>
      </div>
      <Finder open={finding} onOpenChange={setFinding} commands={commands} />
      {workspaceMenu.dialog}
      <AssistantPanel open={asking} onOpenChange={setAsking} />
      <Sheet open={menu} onOpenChange={setMenu}>
        <SheetContent side="left" className="w-72 gap-0 border-white/10 bg-night p-0 text-night-ink">
          <SheetHeader className="sr-only">
            <SheetTitle>{settings.name}</SheetTitle>
          </SheetHeader>
          <Sidebar
            name={settings.name}
            logo={shownLogo}
            switcher={workspaceMenu.button}
            account={<Account onSignOut={signOut} narrow={false} />}
            look={{
              base,
              narrow: false,
              onPick: () => {
                setMenu(false);
              },
            }}
            onFind={() => {
              setMenu(false);
              setFinding(true);
            }}
            assistant={assistant}
          />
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
