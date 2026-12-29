import { ActionMenu, Hint, type ActionItem, Popover, PopoverContent, PopoverTrigger, cn } from '@ew/ui/components';
import { ChevronRight, ExternalLink, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Search, Sparkles } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { useEditMode } from '../../shared/workspace/edit-mode';
import { IconByName } from '../../shared/ui/icons';
import { useFoldedGroups } from './sidebar-state';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { initials } from '../../shared/metadata/layout';
import { useMyWork } from '../records';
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
  children: [],
});
/** Shown once a field can assign a record to someone. */
const MINE = page('mine', 'My work', 'user-check', '/mine');
const BUILDER = page('builder', 'Builder', 'shapes', '/builder');
/** Whoever cannot change workflows sees only how theirs went. */
const RUNS = page('runs', 'Workflow runs', 'workflow', '/workflows/runs');
const SETTINGS = page('settings', 'Settings', 'settings', '/settings');

/** What every part of the sidebar needs to draw itself. */
interface Look {
  readonly base: string;
  /** Icons only, with names on hover. */
  readonly narrow: boolean;
  /** Called when an entry is opened: the phone's menu closes. */
  readonly onPick?: (() => void) | undefined;
}

/**
 * The sidebar: the workspace's name, finding and what waits on you at the top; the workspace's own
 * entries in groups, which scroll by themselves; the platform's pages and you at the bottom. It shows
 * names, or only icons when folded to a rail.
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
  const { loose, groups, pages } = sidebarParts(useNavEntries());
  const { folded, fold } = useFoldedGroups(id);
  const waiting = useWaitingCount();
  const mine = useMyWork();
  const { base, narrow } = look;
  const shown = (e: NavEntry): boolean => !e.hidden;
  const isApprovals = (e: NavEntry): boolean => e.to === '/approvals';
  const foot = [
    ...pages.filter((p) => shown(p) && !isApprovals(p)).map((p) => (p.to === '/workflows' && !changesSetup(can) ? RUNS : p)),
    ...(can('manageMetadata') ? [BUILDER] : []),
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
      <div className={cn('flex shrink-0 flex-col gap-0.5 pb-2', narrow ? 'items-center px-3' : 'px-2.5')}>
        <RowButton
          narrow={narrow}
          label="Find"
          shows="Search"
          onClick={onFind}
          icon={<Search aria-hidden className={ICON} strokeWidth={1.8} />}
        >
          <kbd className="ml-auto font-sans text-xs text-night-muted max-md:hidden">Ctrl K</kbd>
        </RowButton>
        {changesSetup(can) ? (
          <RowButton
            narrow={narrow}
            label="Assistant"
            onClick={assistant.show}
            expanded={assistant.open}
            icon={<Sparkles aria-hidden className={cn(ICON, 'text-night-accent')} strokeWidth={1.8} />}
          />
        ) : null}
        {mine.any ? <Row entry={MINE} look={look} count={mine.count} /> : null}
        {pages
          .filter((p) => shown(p) && isApprovals(p))
          .map((p) => (
            <Row key={p.id} entry={p} look={look} count={waiting} />
          ))}
      </div>
      <div
        className={cn(
          'flex min-h-24 flex-1 flex-col gap-0.5 overflow-y-auto border-t border-white/[0.07] py-2 [scrollbar-color:var(--ew-night-raised)_transparent] [scrollbar-width:thin]',
          narrow ? 'items-center px-3' : 'px-2.5',
        )}
      >
        {loose.filter(shown).map((e) => (
          <Row key={e.id} entry={e} look={look} />
        ))}
        {groups
          .filter((g) => shown(g) && g.children.some(shown))
          .map((g) => (
            <Group
              key={g.id}
              group={g}
              look={look}
              folded={folded.has(g.id)}
              onFold={() => {
                fold(g.id);
              }}
            />
          ))}
      </div>
      <div className={cn('flex shrink-0 flex-col gap-0.5 border-t border-white/[0.07] py-2', narrow ? 'items-center px-3' : 'px-2.5')}>
        {foot.map((p) => (
          <Row key={p.id} entry={p} look={look} />
        ))}
      </div>
      {account}
    </nav>
  );
}

const ICON = 'size-[1.05rem] shrink-0';
const rowClass = (narrow: boolean): string =>
  cn(
    'touch group/row relative flex shrink-0 items-center rounded-lg text-[13.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-night-accent/70',
    narrow ? 'size-10 justify-center' : 'h-8 w-full gap-2.5 px-2.5 text-left',
  );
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

function RowButton({
  narrow,
  label,
  shows = label,
  icon,
  expanded,
  onClick,
  children,
}: {
  narrow: boolean;
  label: string;
  /** What it says beside its icon, when that is not its name. */
  shows?: string;
  icon: ReactNode;
  expanded?: boolean;
  onClick: () => void;
  children?: ReactNode;
}): ReactElement {
  return (
    <Named when={narrow} name={label}>
      <button type="button" aria-label={label} aria-expanded={expanded} className={cn(rowClass(narrow), REST)} onClick={onClick}>
        {icon}
        {narrow ? null : (
          <>
            <span className="truncate">{shows}</span>
            {children}
          </>
        )}
      </button>
    </Named>
  );
}

/** Whether the page on screen is the one an entry opens, or is below it. */
function useHere(base: string): (e: NavEntry) => boolean {
  const { pathname } = useLocation();
  return (e) => {
    if (e.external === true || e.to === undefined || e.to.includes('?')) return false;
    return pathname === `${base}${e.to}` || pathname.startsWith(`${base}${e.to}/`);
  };
}

/** One entry: a page of the app, or a web address in a new tab. */
function Row({ entry, look, count = 0 }: { entry: NavEntry; look: Look; count?: number }): ReactElement {
  const { base, narrow, onPick } = look;
  const here = useHere(base)(entry);
  const className = cn(rowClass(narrow), here ? 'bg-night-raised font-medium text-white' : REST);
  const body = (
    <>
      <IconByName
        name={entry.icon}
        className={cn(ICON, here ? 'text-night-accent' : 'text-night-muted group-hover/row:text-night-ink')}
        strokeWidth={1.8}
      />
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
  return (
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
}

/**
 * Entries under a name. Folded, it still shows the page you are on. On the rail a line stands for its
 * name, and a folded group is one icon that opens its entries beside it.
 */
function Group({ group, look, folded, onFold }: { group: NavEntry; look: Look; folded: boolean; onFold: () => void }): ReactElement {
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
    <div role="group" aria-label={group.label} className="mt-3 flex shrink-0 flex-col gap-0.5 first:mt-0">
      <div className="group/head flex items-center">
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
              !folded && 'rotate-90 opacity-0 group-hover/head:opacity-100 group-focus-within/head:opacity-100 pointer-coarse:opacity-100',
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
  return [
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
    {
      label: 'Edit sidebar',
      separated: true,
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
