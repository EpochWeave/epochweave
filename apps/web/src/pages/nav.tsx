import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Hint,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SimpleDialog,
  cn,
} from '@ew/ui/components';
import type { NavigationElement } from '@ew/shared/contracts';
import { ArrowDown, ArrowUp, ExternalLink, Eye, EyeOff, FolderPlus, GripVertical, Link2, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { useEditMode } from '../app/edit-mode';
import { IconByName } from '../app/icons';
import { useRead, useWorkspace } from '../app/workspace';
import { addNav, moveNav, moveNavInto, navigationElements, navigationTree, removeNav, type NavEntry } from '../domain/navigation';
import { RenameText } from './record/edit';

/** How many approvals and forms wait on you: the Approvals badge. */
export function useWaitingCount(): number {
  return useRead<unknown[]>('workflows.tasks', { filter: 'open' }, { every: 60_000 }).data?.length ?? 0;
}

function ApprovalsBadge({ inList }: { inList?: boolean }): ReactElement | null {
  const n = useWaitingCount();
  if (n === 0) return null;
  const shown = n > 99 ? '99+' : String(n);
  return (
    <>
      <span
        aria-hidden
        className={cn(
          'ew-figures grid h-[18px] min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[11px] font-semibold leading-none text-brand-ink',
          inList === true ? 'ml-auto' : 'absolute -right-0.5 -top-0.5 ring-2 ring-night',
        )}
      >
        {shown}
      </span>
      <span className="sr-only">, {n} waiting on you</span>
    </>
  );
}

const isApprovals = (e: NavEntry): boolean => e.kind === 'page' && e.to === '/approvals';

/** The sidebar entries this workspace shows (its arrangement, or the default one). */
export function useNavEntries(): NavEntry[] {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  const els = edit.navDraft ?? navigationElements(meta);
  return navigationTree(meta, els);
}

/** One rail button: an icon with its name on hover and focus. */
function RailLink({ entry, base }: { entry: NavEntry; base: string }): ReactElement {
  const loc = useLocation();
  if (entry.kind === 'folder') {
    const inside = entry.children.filter((c) => !c.hidden);
    const active = inside.some(
      (c) => c.to !== undefined && c.external !== true && loc.pathname.startsWith(`${base}${c.to.split('?')[0] ?? ''}`) && c.to !== '',
    );
    return (
      <Popover>
        <Hint content={entry.label} side="right">
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={entry.label}
              className={cn(
                'grid size-10 place-items-center rounded-[11px] transition-colors',
                active ? 'bg-night-raised text-white' : 'text-night-muted hover:bg-night-raised hover:text-white',
              )}
            >
              <IconByName name={entry.icon} className="size-[1.15rem]" strokeWidth={1.8} />
            </button>
          </PopoverTrigger>
        </Hint>
        <PopoverContent side="right" align="start" className="w-56 p-1.5">
          <p className="px-2 pb-1 pt-1 text-xs font-medium text-muted-foreground">{entry.label}</p>
          <ul className="flex flex-col">
            {inside.map((c) => (
              <li key={c.id}>
                <EntryLink entry={c} base={base} className="flex h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-sunken" />
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    );
  }
  // Worked out here: the tooltip's trigger joins class names, so a NavLink class function would be lost.
  const path = (entry.to ?? '').split('?')[0] ?? '';
  const here =
    entry.external !== true &&
    entry.to !== undefined &&
    (path === ''
      ? loc.pathname.replace(/\/$/, '') === base
      : loc.pathname === `${base}${path}` || loc.pathname.startsWith(`${base}${path}/`));
  return (
    <Hint content={entry.label} side="right">
      <EntryLink
        entry={entry}
        base={base}
        label={entry.label}
        className={cn(
          'relative grid size-10 place-items-center rounded-[11px] transition-colors',
          here ? 'bg-brand text-brand-ink' : 'text-night-muted hover:bg-night-raised hover:text-white',
        )}
      >
        <IconByName name={entry.icon} className="size-[1.15rem]" strokeWidth={1.8} />
        {isApprovals(entry) ? <ApprovalsBadge /> : null}
      </EntryLink>
    </Hint>
  );
}

/** A link to an entry: inside the app, or a web address in a new tab. */
function EntryLink({
  entry,
  base,
  className,
  label,
  children,
  onPick,
}: {
  entry: NavEntry;
  base: string;
  className: string | ((s: { isActive: boolean }) => string);
  label?: string;
  children?: ReactNode;
  onPick?: () => void;
}): ReactElement {
  const body = children ?? (
    <>
      <IconByName name={entry.icon} className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
      <span className="flex-1 truncate">{entry.label}</span>
      {entry.external === true ? <ExternalLink aria-hidden className="size-3.5 text-muted-foreground" /> : null}
      {isApprovals(entry) ? <ApprovalsBadge inList /> : null}
    </>
  );
  if (entry.external === true)
    return (
      <a
        href={entry.to}
        target="_blank"
        rel="noreferrer"
        aria-label={label !== undefined ? `${label} (opens a new tab)` : undefined}
        className={typeof className === 'function' ? className({ isActive: false }) : className}
        {...(onPick !== undefined ? { onClick: onPick } : {})}
      >
        {body}
      </a>
    );
  return (
    <NavLink
      to={`${base}${entry.to ?? ''}`}
      end={entry.to === ''}
      aria-label={label}
      className={className}
      {...(onPick !== undefined ? { onClick: onPick } : {})}
    >
      {body}
    </NavLink>
  );
}

/** The night rail: the workspace's entries as icons with names on hover. */
export function RailEntries({ base }: { base: string }): ReactElement {
  const entries = useNavEntries().filter((e) => !e.hidden);
  return (
    <nav aria-label="Workspace" className="flex flex-col items-center gap-1">
      {entries.map((e) => (
        <RailLink key={e.id} entry={e} base={base} />
      ))}
    </nav>
  );
}

/** The same entries with their names, for phones (in a sheet). */
export function NavList({ base, onPick, fixed }: { base: string; onPick: () => void; fixed?: boolean }): ReactElement {
  const { can } = useWorkspace();
  const mine = useNavEntries().filter((e) => !e.hidden);
  // The workspace's own pages (builder, AI, settings) are always there, below the arranged entries.
  const page = (id: string, label: string, icon: string, to: string): NavEntry => ({
    id,
    kind: 'page',
    label,
    icon,
    to,
    hidden: false,
    children: [],
  });
  const entries =
    fixed === true
      ? [
          ...(can('manageMetadata')
            ? [page('compose', 'Build with AI', 'sparkles', '/compose'), page('builder', 'Builder', 'shapes', '/builder')]
            : []),
          page('settings', 'Settings', 'settings', '/settings'),
        ]
      : mine;
  const row =
    'touch flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-ink hover:bg-sunken aria-[current=page]:bg-sunken aria-[current=page]:font-semibold';
  return (
    <nav aria-label="Workspace" className="flex flex-col gap-0.5">
      {entries.map((e) =>
        e.kind === 'folder' ? (
          <div key={e.id} className="pt-2">
            <p className="px-2.5 pb-1 text-xs font-medium text-ink-muted">{e.label}</p>
            {e.children
              .filter((c) => !c.hidden)
              .map((c) => (
                <EntryLink key={c.id} entry={c} base={base} className={row} onPick={onPick} />
              ))}
          </div>
        ) : (
          <EntryLink key={e.id} entry={e} base={base} className={row} onPick={onPick} />
        ),
      )}
    </nav>
  );
}

function SortableEntry({ id, children, className }: { id: string; children: ReactNode; className?: string }): ReactElement {
  const { setNodeRef, transform, transition, isDragging, attributes, listeners } = useSortable({ id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('relative', isDragging && 'z-10', className)}
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label="Move"
          className="cursor-grab touch-none rounded p-0.5 text-night-muted hover:bg-night-raised hover:text-white"
          {...attributes}
          {...listeners}
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
        {children}
      </div>
    </li>
  );
}

/**
 * The sidebar in edit mode: every entry with its name, to drag (or move with the keyboard or the
 * menu), hide, rename, put in folders, and new folders and links.
 */
export function NavEditor(): ReactElement {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  const els = edit.navDraft ?? [];
  const tree = navigationTree(meta, els);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [linking, setLinking] = useState(false);
  const folders = tree.filter((e) => e.kind === 'folder');
  const set = (next: NavigationElement[]): void => {
    edit.changeNav(next);
  };
  const patch = (id: string, p: Partial<NavigationElement>): void => {
    set(
      els.map((e) =>
        e.id === id ? (Object.fromEntries(Object.entries({ ...e, ...p }).filter(([, v]) => v !== undefined)) as NavigationElement) : e,
      ),
    );
  };
  const list = (entries: readonly NavEntry[], depth: number): ReactElement => {
    const onDragEnd = (ev: DragEndEvent): void => {
      const to = entries.findIndex((x) => x.id === ev.over?.id);
      if (ev.over === null || to < 0) return;
      set(moveNav(els, String(ev.active.id), to));
    };
    return (
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={entries.map((e) => e.id)} strategy={verticalListSortingStrategy}>
          <ul className={cn('flex flex-col gap-0.5', depth > 0 && 'ml-6 border-l border-night-raised pl-1.5')}>
            {entries.map((e, i) => {
              return (
                <SortableEntry key={e.id} id={e.id}>
                  <div
                    className={cn(
                      'flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5',
                      e.hidden ? 'opacity-50' : '',
                      e.kind === 'folder' && 'font-semibold',
                    )}
                  >
                    <IconByName name={e.icon} className="size-4 shrink-0 text-night-muted" strokeWidth={1.8} />
                    <RenameText
                      value={e.label}
                      label={e.label}
                      className={cn('min-w-0 flex-1 truncate text-night-ink hover:bg-night-raised', e.hidden && 'line-through')}
                      onRename={(v) => {
                        patch(e.id, { label: v });
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    aria-label={e.hidden ? `Show ${e.label}` : `Hide ${e.label}`}
                    aria-pressed={e.hidden}
                    className="grid size-7 place-items-center rounded-md text-night-muted hover:bg-night-raised hover:text-white"
                    onClick={() => {
                      patch(e.id, { hidden: e.hidden ? undefined : true });
                    }}
                  >
                    {e.hidden ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={`More about ${e.label}`}
                        className="grid size-7 place-items-center rounded-md text-night-muted hover:bg-night-raised hover:text-white"
                      >
                        <MoreHorizontal aria-hidden className="size-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        disabled={i === 0}
                        onSelect={() => {
                          set(moveNav(els, e.id, i - 1));
                        }}
                      >
                        <ArrowUp aria-hidden />
                        Move up
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={i === entries.length - 1}
                        onSelect={() => {
                          set(moveNav(els, e.id, i + 1));
                        }}
                      >
                        <ArrowDown aria-hidden />
                        Move down
                      </DropdownMenuItem>
                      {e.kind !== 'folder' && (folders.length > 0 || depth > 0) ? (
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>Put in folder</DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            {depth > 0 ? (
                              <DropdownMenuItem
                                onSelect={() => {
                                  set(moveNavInto(els, e.id, undefined));
                                }}
                              >
                                Out of the folder
                              </DropdownMenuItem>
                            ) : null}
                            {folders.map((f) => (
                              <DropdownMenuItem
                                key={f.id}
                                onSelect={() => {
                                  set(moveNavInto(els, e.id, f.id));
                                }}
                              >
                                {f.label}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      ) : null}
                      {e.kind === 'folder' || e.kind === 'link' ? (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              set(removeNav(els, e.id));
                            }}
                          >
                            <Trash2 aria-hidden />
                            {e.kind === 'folder' ? 'Remove folder (keeps its entries)' : 'Remove link'}
                          </DropdownMenuItem>
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </SortableEntry>
              );
            })}
          </ul>
        </SortableContext>
      </DndContext>
    );
  };
  return (
    <div className="flex h-full w-[232px] flex-col gap-1 overflow-y-auto bg-night px-3 py-3.5 text-night-ink/80">
      <p className="px-1.5 text-xs text-night-muted">Drag to reorder, or use each entry's menu. Hidden entries stay here, greyed.</p>
      {list(tree, 0)}
      {folders.map((f) =>
        f.children.length > 0 ? (
          <div key={f.id}>
            <p className="px-1.5 pb-1 text-xs font-medium text-night-muted">In {f.label}</p>
            {list(f.children, 1)}
          </div>
        ) : null,
      )}
      <div className="mt-1 flex flex-col gap-1.5">
        <Button
          variant="outline"
          size="sm"
          className="h-[34px] justify-center rounded-[9px] border-dashed border-white/15 bg-transparent font-normal text-night-ink/80 hover:bg-night-raised hover:text-white"
          onClick={() => {
            set(addNav(els, { kind: 'folder', label: 'New folder' }, 'folder'));
          }}
        >
          <FolderPlus aria-hidden />
          New folder
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-[34px] justify-center rounded-[9px] border-dashed border-white/15 bg-transparent font-normal text-night-ink/80 hover:bg-night-raised hover:text-white"
          onClick={() => {
            setLinking(true);
          }}
        >
          <Link2 aria-hidden />
          Add link
        </Button>
        <AddViewOrScreen els={els} onAdd={set} />
      </div>
      {linking ? (
        <AddLinkDialog
          onClose={() => {
            setLinking(false);
          }}
          onAdd={(label, url) => {
            set(addNav(els, { kind: 'link', label, url }, 'link'));
            setLinking(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** Saved views and screens that are not in the sidebar yet. */
function AddViewOrScreen({
  els,
  onAdd,
}: {
  els: readonly NavigationElement[];
  onAdd: (e: NavigationElement[]) => void;
}): ReactElement | null {
  const { meta } = useWorkspace();
  const inNav = new Set(els.flatMap((e) => [e.view, e.screen].filter((x): x is string => x !== undefined)));
  const views = meta
    .objects()
    .flatMap((o) => meta.views(o.props.key).map((v) => ({ v, o })))
    .filter(({ v }) => !inNav.has(v.id));
  const screens = meta.screens().filter((s) => !inNav.has(s.id));
  if (views.length === 0 && screens.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-[34px] justify-center rounded-[9px] border-dashed border-white/15 bg-transparent font-normal text-night-ink/80 hover:bg-night-raised hover:text-white"
        >
          <Plus aria-hidden />
          Add a view or screen
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
        {views.length > 0 ? <DropdownMenuLabel>Saved views</DropdownMenuLabel> : null}
        {views.map(({ v, o }) => (
          <DropdownMenuItem
            key={v.id}
            onSelect={() => {
              onAdd(addNav(els, { kind: 'view', view: v.id, label: `${o.props.labelPlural}: ${v.props.name}` }, 'view'));
            }}
          >
            {o.props.labelPlural}: {v.props.name}
          </DropdownMenuItem>
        ))}
        {screens.length > 0 ? <DropdownMenuLabel>Screens</DropdownMenuLabel> : null}
        {screens.map((s) => (
          <DropdownMenuItem
            key={s.id}
            onSelect={() => {
              onAdd(addNav(els, { kind: 'screen', screen: s.id }, 'screen'));
            }}
          >
            {s.props.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AddLinkDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (label: string, url: string) => void }): ReactElement {
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('https://');
  const valid = (() => {
    try {
      return new URL(url).protocol === 'https:' && label.trim() !== '';
    } catch {
      return false;
    }
  })();
  return (
    <SimpleDialog
      open
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
      title="Add a link"
      description="A web address in the sidebar, opened in a new tab. Only https addresses."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!valid}
            onClick={() => {
              onAdd(label.trim(), url.trim());
            }}
          >
            Add link
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="link-label">Name</Label>
          <Input
            id="link-label"
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="link-url">Address</Label>
          <Input
            id="link-url"
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
            }}
          />
        </div>
      </div>
    </SimpleDialog>
  );
}
