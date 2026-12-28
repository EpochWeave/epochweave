import { Button, EmptyState, cn } from '@ew/ui/components';
import { Check } from 'lucide-react';
import { useEffect, type ReactElement } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { countryName } from '../../shared/format/countries';
import { resolveStart } from './domain/start';
import { useNavEntries } from '../sidebar';

/** What `setup.status` says: the owners' checklist (spec workspace-start section 2). */
export interface SetupStatus {
  readonly owner: boolean;
  readonly show: boolean;
  readonly items: readonly { key: 'name' | 'logo' | 'place' | 'money' | 'modules' | 'team'; done: boolean }[];
  readonly done: number;
  readonly total: number;
  readonly confirmed: readonly ('place' | 'money' | 'work')[];
  readonly dismissed: boolean;
  readonly baseLocked: boolean;
}

const LAST_WORKSPACE = 'ew:last-workspace';
const onboarded = (id: string): string => `ew:onboarding-seen:${id}`;

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be off (private windows); remembering is a convenience.
  }
}

/** The workspace opened last on this device, for "/" (spec workspace-start section 4). */
export const lastWorkspace = (): string | null => stored(LAST_WORKSPACE);

/** Remember this workspace as the one to open next time. */
export function useRememberWorkspace(id: string): void {
  useEffect(() => {
    if (id !== '') store(LAST_WORKSPACE, id);
  }, [id]);
}

/** Onboarding was shown on this device: opening the workspace goes to the start page from now on. */
export function useOnboardingSeen(id: string): void {
  useEffect(() => {
    store(onboarded(id), '1');
  }, [id]);
}

/** Where this person's start page is, inside the workspace (undefined: nothing to open). */
export function useStartPath(): string | undefined {
  const { meta, settings } = useWorkspace();
  const entries = useNavEntries();
  return resolveStart(meta, entries, settings.start.page);
}

/**
 * Opening a workspace: owners who have not started setting up go to onboarding once; everyone
 * else goes to their start page. `opening` draws the page at an address while that is decided.
 */
export function StartPage({ opening }: { opening: (path: string) => ReactElement }): ReactElement {
  const { id } = useWorkspace();
  const status = useRead<SetupStatus>('setup.status');
  const path = useStartPath();
  const base = `/w/${id}`;
  if (status.isLoading) return opening(path ?? '');
  const s = status.data;
  // Onboarding remembers it was shown (useOnboardingSeen), so this sends owners there once.
  if (s?.owner === true && s.confirmed.length === 0 && !s.dismissed && stored(onboarded(id)) === null)
    return <Navigate to={`${base}/setup`} replace />;
  if (path !== undefined) return <Navigate to={`${base}${path}`} replace />;
  return (
    <div className="flex flex-1 flex-col">
      {s?.show === true ? <SetupCard status={s} /> : null}
      <div className="p-6">
        <EmptyState title="Nothing to open yet">
          {s?.owner === true
            ? 'Set up the workspace to decide what it keeps.'
            : 'Ask an owner to add what this workspace keeps, or to show you a page.'}
        </EmptyState>
        {s?.owner === true ? (
          <div className="mt-4 flex justify-center">
            <Button asChild>
              <Link to={`${base}/setup`}>Set up the workspace</Link>
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The setup card shows on the start page itself, for owners, until setup is done or hidden. */
export function StartSetupCard(): ReactElement | null {
  const { id } = useWorkspace();
  const loc = useLocation();
  const path = useStartPath();
  const status = useRead<SetupStatus>('setup.status');
  const here = path !== undefined && `${loc.pathname}${loc.search}`.replace(/\/$/, '') === `/w/${id}${path}`;
  if (!here || status.data?.show !== true) return null;
  return <SetupCard status={status.data} />;
}

const NUMBER_WORDS = ['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];

/** What is left to set up, with a way to each item (design "Start page with the setup checklist"). */
export function SetupCard({ status }: { status: SetupStatus }): ReactElement {
  const { id, settings, meta } = useWorkspace();
  const dismiss = useWrite<{ hidden: boolean }>('setup.dismiss');
  const base = `/w/${id}`;
  const l = settings.locale;
  const modules = meta.resolved.modules.map((m) => m.key.charAt(0).toUpperCase() + m.key.slice(1).replace(/[-_]/g, ' '));
  const detail: Record<
    SetupStatus['items'][number]['key'],
    { title: string; done: string; todo: string; action?: { label: string; to: string } }
  > = {
    name: { title: 'Name', done: settings.name, todo: settings.name },
    logo: {
      title: 'Logo',
      done: 'Shows in the sidebar and on documents',
      todo: 'Shows in the sidebar and on documents',
      action: { label: 'Add logo', to: `${base}/settings/branding` },
    },
    place: {
      title: 'Country and formats',
      done: [l.country !== undefined ? countryName(l.country) : undefined, l.timeZone, `week starts ${l.weekStart}`]
        .filter(Boolean)
        .join(', '),
      todo: 'Time zone, week start and how dates and numbers look',
      action: { label: 'Choose', to: `${base}/setup?step=place` },
    },
    money: {
      title: 'Base currency',
      done: `${l.baseCurrency}${status.baseLocked ? ', locked now that amounts are converted to it' : ', locks after the first converted amount'}`,
      todo: 'The currency reports add up in',
      action: { label: 'Choose', to: `${base}/setup?step=money` },
    },
    modules: {
      title: 'What you keep',
      done: modules.length > 0 ? modules.join(', ') : 'Records of your own',
      todo: 'Describe your business, or choose modules',
      action: { label: 'Start', to: `${base}/setup?step=work` },
    },
    team: {
      title: 'Your team',
      done: 'Others have joined',
      todo: 'Invite people and give them roles',
      action: { label: 'Invite', to: `${base}/settings/members` },
    },
  };
  const pct = status.total === 0 ? 0 : Math.round((status.done / status.total) * 100);
  return (
    <section
      aria-labelledby="setup-card"
      className="mx-6 mt-5 flex flex-wrap gap-x-8 gap-y-2 rounded-sheet border border-rule px-5 pb-2 pt-4"
    >
      <div className="flex min-w-60 flex-1 flex-col gap-2.5 pb-3">
        <h2 id="setup-card" className="text-[17px] font-semibold text-ink">
          Finish setting up
        </h2>
        <p className="text-[13.5px] leading-relaxed text-ink-muted">
          {NUMBER_WORDS[status.done] ?? String(status.done)} of {NUMBER_WORDS[status.total]?.toLowerCase() ?? String(status.total)} done.
          Only owners see this, and it goes away when the list is done.
        </p>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuenow={status.done}
          aria-valuemin={0}
          aria-valuemax={status.total}
          className="h-1.5 max-w-64 overflow-hidden rounded-full bg-sunken"
        >
          <span className="block h-full bg-primary" style={{ width: `${String(pct)}%` }} />
        </div>
        <div>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5 text-ink-muted"
            disabled={dismiss.isPending}
            onClick={() => {
              dismiss.mutate({ hidden: true });
            }}
          >
            Hide for now
          </Button>
        </div>
      </div>
      <ul className="grid min-w-0 flex-[2_1_26rem] grid-cols-1 gap-x-7 sm:grid-cols-2">
        {status.items.map((item) => {
          const d = detail[item.key];
          return (
            <li key={item.key} className="grid grid-cols-[22px_1fr_auto] items-center gap-3 border-t border-rule py-2.5">
              {item.done ? (
                <span className="grid size-[22px] place-items-center rounded-full bg-primary text-primary-ink">
                  <Check aria-hidden className="size-3" strokeWidth={2.6} />
                  <span className="sr-only">Done:</span>
                </span>
              ) : (
                <span className="size-[22px] rounded-full border-[1.5px] border-rule-strong bg-paper">
                  <span className="sr-only">To do:</span>
                </span>
              )}
              <span className="min-w-0">
                <span className={cn('block', item.done ? 'text-ink-muted' : 'font-semibold text-ink')}>{d.title}</span>
                <span className="block truncate text-[12.5px] text-ink-muted">{item.done ? d.done : d.todo}</span>
              </span>
              {!item.done && d.action ? (
                <Button variant="outline" size="sm" asChild>
                  <Link to={d.action.to}>{d.action.label}</Link>
                </Button>
              ) : (
                <span />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
