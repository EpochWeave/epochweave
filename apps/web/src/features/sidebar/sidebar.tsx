import { ActionMenu, Hint, type ActionItem, Popover, PopoverContent, PopoverTrigger, cn } from '@ew/ui/components';
import { ChevronRight, ExternalLink, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, Search, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { useEditMode } from '../../shared/workspace/edit-mode';
import { IconByName } from '../../shared/ui/icons';
import { useFoldedGroups } from './sidebar-state';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { initials } from '../../shared/metadata/layout';
import { navigationElements, navigationTree, sidebarParts, type NavEntry } from './domain/navigation';
import { changesSetup, seesSettings } from '../../shared/workspace/access';

/** How many approvals and forms wait on you: the Approvals badge. */
export function useWaitingCount(): number {
  return useRead<unknown[]>('workflows.tasks', { filter: 'open' }, { every: 60_000 }).data?.length ?? 0;
}

/** The sidebar entries this workspace shows (its arrangement, or the default one). */
export function useNavEntries(): NavEntry[] {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  return navigationTree(meta, edit.navDraft ?? navigationElements(meta));
}

const page = (id: string, label: string, icon: string, to: string): NavEntry => ({
  id,
  kind: 'page',
  label,
  icon,
  to,
  hidden: false,
  added: false,
  children: [],
});
/** Whoever cannot change workflows sees only how theirs went. */
const RUNS = page('runs', 'Workflow runs', 'workflow', '/workflows/runs');
const SETTINGS = page('settings', 'Settings', 'settings', '/settings');

/** Entries in no group, under a name of their own once there is more than one list. */
const section = (id: string, label: string, icon: string, children: readonly NavEntry[]): NavEntry => ({
  id,
  kind: 'folder',
  label,
  icon,
  hidden: false,
  added: false,
  children,
});
const PINNED = 'pinned';
const REST_OF_IT = 'workspace';

/** What every part of the sidebar needs to draw itself. */
interface Look {
  readonly base: string;
  /** Icons only, with names on hover. */
  readonly narrow: boolean;
  /** Called when an entry is opened: the phone's menu closes. */
  readonly onPick?: (() => void) | undefined;
}

/**
 * The sidebar: the workspace's name, finding, and what waits on you at the top; the workspace's own
 * entries in the middle, which scroll by themselves: pinned reports, then records in their groups; reports,
 * workflows, settings and you at the bottom. It shows names, or only icons when folded to a rail.
 */
export function Sidebar({
  name,
  logo,
  switcher,
  account,
  look,
  onToggle,
  onFind,
  assistant,
}: {
  name: string;
  logo: ReactNode;
  /** Other workspaces and how this one is set up, as a button beside the name; nothing for people who have neither. */
  switcher?: ReactElement | undefined;
  account: ReactNode;
  look: Look;
  /** Left out where the sidebar cannot fold (the phone's menu). */
  onToggle?: (() => void) | undefined;
  onFind: () => void;
  assistant: { readonly open: boolean; readonly show: () => void };
}): ReactElement {
  const { id, can } = useWorkspace();
  const { pinned, loose, groups, pages } = sidebarParts(useNavEntries());
  const { folded, fold } = useFoldedGroups(id);
  const waiting = useWaitingCount();
  const { base, narrow } = look;
  const shown = (e: NavEntry): boolean => !e.hidden;
  const waits = (e: NavEntry): boolean => e.to === '/approvals';
  const sections = [
    section(PINNED, 'Pinned', 'bookmark', pinned),
    section(REST_OF_IT, groups.length > 0 ? 'Workspace' : 'Records', 'layers', loose),
    ...groups,
  ].filter((g) => shown(g) && g.children.some(shown));
  const middle = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    middle.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [pathname, narrow]);
  const foot = [
    ...pages.filter((p) => shown(p) && !waits(p)).map((p) => (p.to === '/workflows' && !changesSetup(can) ? RUNS : p)),
    ...(seesSettings(can) ? [SETTINGS] : []),
  ];
  return (
    <nav aria-label="Workspace" className="flex min-h-0 flex-1 flex-col text-night-ink">
      <div
        className={cn(
          'flex shrink-0 items-center gap-1 pb-3 pt-3.5',
          narrow ? 'flex-col px-3' : 'pl-3.5',
          !narrow && (onToggle === undefined ? 'pr-14' : 'pr-2.5'),
        )}
      >
        <NavLink
          to={base}
          end
          aria-label={`${name}: start page`}
          onClick={look.onPick}
          className={cn(
            'touch flex min-w-0 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-night-accent/70',
            narrow ? 'size-10 justify-center' : 'h-9 flex-1',
          )}
        >
          <span className="grid size-7 shrink-0 place-items-center">{logo}</span>
          {narrow ? null : <span className="truncate text-[15px] font-semibold tracking-tight text-white">{name}</span>}
        </NavLink>
        {switcher}
        {onToggle !== undefined ? (
          <Tool label={narrow ? 'Open the sidebar' : 'Fold the sidebar'} hint="Ctrl B" onClick={onToggle} expanded={!narrow}>
            {narrow ? <PanelLeftOpen aria-hidden className="size-[1.1rem]" /> : <PanelLeftClose aria-hidden className="size-[1.1rem]" />}
          </Tool>
        ) : null}
      </div>
      <div className={cn('flex shrink-0 flex-col gap-0.5 pb-3', narrow ? 'items-center px-3' : 'px-2.5')}>
        <div className={cn('flex', narrow ? 'flex-col items-center gap-0.5' : 'gap-1.5 pb-2')}>
          <Named when={narrow} name="Find">
            <button
              type="button"
              aria-label="Find"
              className={cn(
                narrow ? cn(rowClass(true), REST) : FIELD,
                !narrow && 'min-w-0 flex-1 gap-2.5 pl-[11px] pr-2 text-night-muted hover:text-night-ink',
              )}
              onClick={onFind}
            >
              <Search aria-hidden className={ICON} strokeWidth={1.8} />
              {narrow ? null : (
                <>
                  <span>Search</span>
                  <kbd className="ml-auto font-sans text-[11px] text-night-muted max-md:hidden">Ctrl K</kbd>
                </>
              )}
            </button>
          </Named>
          {changesSetup(can) ? (
            <Hint content="Assistant" side={narrow ? 'right' : 'bottom'}>
              <button
                type="button"
                aria-label="Assistant"
                aria-expanded={assistant.open}
                className={cn(
                  narrow ? cn(rowClass(true), REST) : cn(FIELD, 'w-9 justify-center'),
                  'text-night-accent hover:text-night-accent',
                )}
                onClick={assistant.show}
              >
                <Sparkles aria-hidden className={ICON} strokeWidth={1.8} />
              </button>
            </Hint>
          ) : null}
        </div>
        {pages
          .filter((p) => shown(p) && waits(p))
          .map((p) => (
            <Row key={p.id} entry={p} look={look} count={waiting} />
          ))}
      </div>
      <div
        ref={middle}
        className={cn(
          'flex min-h-24 flex-1 flex-col overflow-y-auto pb-5 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.25rem),transparent)] [scrollbar-color:var(--ew-night-raised)_transparent] [scrollbar-width:thin]',
          narrow ? 'items-center px-3' : 'px-2.5',
        )}
      >
        {sections.map((g) => (
          <Group
            key={g.id}
            group={g}
            look={look}
            named={sections.length > 1 || groups.includes(g)}
            folded={folded.has(g.id)}
            onFold={() => {
              fold(g.id);
            }}
          />
        ))}
      </div>
      {foot.length === 0 ? null : narrow || foot.length === 1 ? (
        <div className={cn('flex shrink-0 flex-col gap-0.5 border-t border-white/[0.07] py-2', narrow ? 'items-center px-3' : 'px-2.5')}>
          {foot.map((p) => (
            <Row key={p.id} entry={p} look={look} />
          ))}
        </div>
      ) : (
        <Dock entries={foot} look={look} />
      )}
      {account}
    </nav>
  );
}

const ICON = 'size-[1.05rem] shrink-0';
const rowClass = (narrow: boolean): string =>
  cn(
    'touch group/row relative flex shrink-0 items-center rounded-lg text-[13.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-night-accent/70',
    narrow ? 'size-10 justify-center' : 'h-[34px] w-full gap-2.5 px-2 text-left',
  );
/** An icon's place. What the workspace keeps has a tile there, which fills on the page you are on; pages of the platform have none. */
const TILE = 'grid size-6 shrink-0 place-items-center rounded-md transition-colors';
const TILE_REST = 'bg-white/[0.06] text-night-ink/75 group-hover/row:bg-white/[0.1] group-hover/row:text-white';
const TILE_HERE = 'bg-night-accent text-night-accent-ink';
/** The search field and the button beside it. */
const FIELD =
  'touch flex h-9 shrink-0 items-center rounded-lg border border-white/[0.08] bg-white/[0.05] text-[13.5px] outline-none transition-colors hover:border-white/[0.14] hover:bg-white/[0.08] focus-visible:ring-2 focus-visible:ring-night-accent/70';
const REST = 'text-night-ink/80 hover:bg-white/[0.06] hover:text-white';

/** Its name beside a control that shows only an icon. */
function Named({ when, name, children }: { when: boolean; name: ReactNode; children: ReactElement }): ReactElement {
  return when ? (
    <Hint content={name} side="right">
      {children}
    </Hint>
  ) : (
    children
  );
}

function Tool({
  label,
  hint,
  expanded,
  onClick,
  children,
}: {
  label: string;
  hint: string;
  expanded: boolean;
  onClick: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <Hint content={`${label} (${hint})`} side="right">
      <button
        type="button"
        aria-label={label}
        aria-expanded={expanded}
        className="grid size-8 shrink-0 place-items-center rounded-lg text-night-muted outline-none transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:ring-2 focus-visible:ring-night-accent/70"
        onClick={onClick}
      >
        {children}
      </button>
    </Hint>
  );
}

/** Pages of Settings that have an address of their own. */
const OF_SETTINGS = /^\/(builder|compose)(\/|$)/;

/** Whether the page on screen is the one an entry opens, or is below it. */
function useHere(base: string): (e: NavEntry) => boolean {
  const { pathname } = useLocation();
  return (e) => {
    if (e.external === true || e.to === undefined || e.to.includes('?')) return false;
    if (e.to === '/settings' && OF_SETTINGS.test(pathname.slice(base.length))) return true;
    return pathname === `${base}${e.to}` || pathname.startsWith(`${base}${e.to}/`);
  };
}

/** One entry: a page of the app, or a web address in a new tab. */
function Row({ entry, look, count = 0 }: { entry: NavEntry; look: Look; count?: number }): ReactElement {
  const { base, narrow, onPick } = look;
  const here = useHere(base)(entry);
  const { meta, access } = useWorkspace();
  const makes =
    !narrow && entry.kind === 'object' && access.canCreate.includes(entry.object ?? '') ? meta.object(entry.object ?? '') : undefined;
  const className = cn(rowClass(narrow), makes && 'pointer-fine:pr-8', here ? 'bg-night-raised font-medium text-white' : REST);
  const body = (
    <>
      <span
        aria-hidden
        className={cn(TILE, here ? TILE_HERE : entry.kind === 'page' ? 'text-night-muted group-hover/row:text-night-ink' : TILE_REST)}
      >
        <IconByName name={entry.icon} className="size-4" strokeWidth={1.8} />
      </span>
      <span className={narrow ? 'sr-only' : 'min-w-0 flex-1 truncate'}>{entry.label}</span>
      {entry.external === true ? (
        <>
          <span className="sr-only">(opens a new tab)</span>
          {narrow ? null : <ExternalLink aria-hidden className="size-3.5 text-night-muted" />}
        </>
      ) : null}
      {count > 0 ? <span className="sr-only">{count} waiting on you</span> : null}
      {count > 0 ? (
        <span
          aria-hidden
          className={cn(
            'ew-figures grid h-[18px] min-w-[18px] place-items-center rounded-full bg-night-accent px-1 text-[11px] font-semibold leading-none text-night-accent-ink',
            narrow && 'absolute -right-0.5 -top-0.5 ring-2 ring-night',
          )}
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </>
  );
  const link = (
    <Named when={narrow} name={entry.label}>
      {entry.external === true ? (
        <a href={entry.to} target="_blank" rel="noreferrer" className={className} onClick={onPick}>
          {body}
        </a>
      ) : (
        <NavLink to={`${base}${entry.to ?? ''}`} aria-current={here ? 'page' : undefined} className={className} onClick={onPick}>
          {body}
        </NavLink>
      )}
    </Named>
  );
  if (!makes) return link;
  const label = `New ${makes.props.labelSingular.toLowerCase()}`;
  return (
    <div className="group/make relative shrink-0">
      {link}
      <Hint content={label} side="right">
        <Link
          to={`${base}/o/${makes.props.key}?new=1`}
          aria-label={label}
          className="absolute right-[5px] top-[5px] grid size-6 place-items-center rounded-md text-night-muted opacity-0 outline-none transition-opacity hover:bg-white/10 hover:text-white focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-night-accent/70 group-hover/make:opacity-100 pointer-coarse:hidden"
        >
          <Plus aria-hidden className="size-4" />
        </Link>
      </Hint>
    </div>
  );
}

/** The platform's pages in one bar at the foot: apart from the records, and one row high. */
function Dock({ entries, look }: { entries: readonly NavEntry[]; look: Look }): ReactElement {
  const here = useHere(look.base);
  return (
    <div className="flex shrink-0 gap-1 border-t border-white/[0.07] p-2">
      {entries.map((e) => (
        <NavLink
          key={e.id}
          to={`${look.base}${e.to ?? ''}`}
          aria-current={here(e) ? 'page' : undefined}
          onClick={look.onPick}
          className={cn(
            'flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-[11.5px] leading-none outline-none transition-colors focus-visible:ring-2 focus-visible:ring-night-accent/70',
            here(e) ? 'bg-night-raised font-medium text-white' : 'text-night-ink/75 hover:bg-white/[0.06] hover:text-white',
          )}
        >
          <IconByName name={e.icon} className={cn(ICON, here(e) ? 'text-night-accent' : 'text-night-muted')} strokeWidth={1.8} />
          <span className="max-w-full truncate">{e.label}</span>
        </NavLink>
      ))}
    </div>
  );
}

/**
 * Entries under a name. Folded, it still shows the page you are on. On the rail a line stands for its
 * name, and a folded group is one icon that opens its entries beside it.
 */
function Group({
  group,
  look,
  named,
  folded: asked,
  onFold,
}: {
  group: NavEntry;
  look: Look;
  /** Left without a name when it is the only list there is. */
  named: boolean;
  folded: boolean;
  onFold: () => void;
}): ReactElement {
  const folded = asked && named;
  const here = useHere(look.base);
  const actions = useGroupActions(group, look.onPick);
  const entries = group.children.filter((c) => !c.hidden);
  if (look.narrow)
    return (
      <div
        role="group"
        aria-label={group.label}
        className="mt-1.5 flex shrink-0 flex-col items-center gap-0.5 border-t border-white/[0.09] pt-2 first:mt-0 first:border-t-0 first:pt-0"
      >
        {folded ? <GroupMenu group={group} entries={entries} look={look} /> : entries.map((e) => <Row key={e.id} entry={e} look={look} />)}
      </div>
    );
  const visible = folded ? entries.filter(here) : entries;
  return (
    <div role="group" aria-label={group.label} className="flex shrink-0 flex-col gap-0.5 pb-3 last:pb-0">
      {named ? (
        <div className="group/head sticky top-0 z-[1] flex items-center bg-night">
          <button
            type="button"
            aria-expanded={!folded}
            className="touch flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md px-2.5 text-left text-xs font-medium text-night-muted outline-none transition-colors hover:text-night-ink focus-visible:ring-2 focus-visible:ring-night-accent/70"
            onClick={onFold}
          >
            <span className="truncate">{group.label}</span>
            <ChevronRight
              aria-hidden
              className={cn(
                'size-3.5 shrink-0 transition-[transform,opacity] motion-reduce:transition-none',
                !folded &&
                  'rotate-90 opacity-0 group-hover/head:opacity-100 group-focus-within/head:opacity-100 pointer-coarse:opacity-100',
              )}
            />
            {folded ? <span className="ew-figures ml-auto">{entries.length}</span> : null}
          </button>
          {actions.length > 0 ? (
            <ActionMenu
              label={`More about ${group.label}`}
              align="start"
              trigger={
                <button
                  type="button"
                  className="touch grid size-7 shrink-0 place-items-center rounded-md text-night-muted opacity-0 outline-none transition-opacity hover:bg-white/[0.06] hover:text-white focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-night-accent/70 group-hover/head:opacity-100 data-[state=open]:opacity-100 pointer-coarse:w-11 pointer-coarse:opacity-100"
                >
                  <MoreHorizontal aria-hidden className="size-4" />
                </button>
              }
              items={actions}
            />
          ) : null}
        </div>
      ) : null}
      {visible.map((e) => (
        <Row key={e.id} entry={e} look={look} />
      ))}
    </div>
  );
}

/** What people who arrange the sidebar can do to a group from its own menu. */
function useGroupActions(group: NavEntry, onPick: (() => void) | undefined): readonly ActionItem[] {
  const { can, meta } = useWorkspace();
  const edit = useEditMode();
  if (!can('manageViews') || edit.target !== undefined) return [];
  const start = (act?: 'rename' | 'link'): void => {
    onPick?.();
    edit.start({
      kind: 'navigation',
      elements: navigationElements(meta),
      ...(act !== undefined ? { first: { group: group.id, act } } : {}),
    });
  };
  const fixed = group.id === PINNED || group.id === REST_OF_IT;
  return [
    ...(fixed
      ? []
      : [
          {
            label: 'Rename group',
            onSelect: () => {
              start('rename');
            },
          },
          {
            label: 'Add link',
            onSelect: () => {
              start('link');
            },
          },
        ]),
    {
      label: 'Edit sidebar',
      separated: !fixed,
      onSelect: () => {
        start();
      },
    },
  ];
}

function GroupMenu({ group, entries, look }: { group: NavEntry; entries: readonly NavEntry[]; look: Look }): ReactElement {
  const here = useHere(look.base);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint content={group.label} side="right">
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={group.label}
            className={cn(
              rowClass(true),
              entries.some(here) ? 'bg-night-raised text-night-accent' : 'text-night-muted hover:bg-white/[0.06] hover:text-white',
            )}
          >
            {group.icon === 'folder' ? (
              // Several plain folders look the same here, so a group without an icon of its own shows its letter.
              <span aria-hidden className="grid size-6 place-items-center rounded-md border border-current/40 text-[11px] font-semibold">
                {initials(group.label).slice(0, 1)}
              </span>
            ) : (
              <IconByName name={group.icon} className={ICON} strokeWidth={1.8} />
            )}
          </button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        side="right"
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-60 gap-0.5 overflow-y-auto border-white/10 bg-night p-2"
      >
        <p className="px-2.5 pb-1 pt-0.5 text-xs font-medium text-night-muted">{group.label}</p>
        {entries.map((e) => (
          <Row
            key={e.id}
            entry={e}
            look={{
              ...look,
              narrow: false,
              onPick: () => {
                setOpen(false);
              },
            }}
          />
        ))}
      </PopoverContent>
    </Popover>
  );
}
