import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { NavigationElement } from '@ew/shared/contracts';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Input,
  Label,
  SimpleDialog,
  cn,
} from '@ew/ui/components';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  FolderPlus,
  GripVertical,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Shapes,
  Trash2,
  WandSparkles,
} from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useEditMode } from '../../shared/workspace/edit-mode';
import { IconByName } from '../../shared/ui/icons';
import { IconDialog } from '../../shared/ui/icon-dialog';
import { useWorkspace } from '../../shared/workspace/workspace';
import {
  addNav,
  isCustom,
  moveRow,
  moveToGroup,
  navigationTree,
  notInSidebar,
  removeNav,
  sidebarParts,
  sidebarRows,
  suggestedNavigation,
  type NavEntry,
} from './domain/navigation';
import { RenameText } from '../../shared/ui/rename-text';

const TOOL =
  'grid size-7 shrink-0 place-items-center rounded-md pointer-coarse:size-11 text-night-muted outline-none hover:bg-white/[0.08] hover:text-white focus-visible:ring-2 focus-visible:ring-night-accent/70';

/**
 * The sidebar while it is edited: one list of loose entries and groups, to drag or to move from each
 * entry's menu. Every entry can have another icon. What people made themselves (groups, links, saved
 * views) can be renamed; records, screens and reports keep their own names. What was put here by hand can
 * be taken out again. It is saved for the whole workspace.
 */
export function SidebarEditor(): ReactElement {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  const els = edit.navDraft ?? [];
  const tree = navigationTree(meta, els);
  const rows = sidebarRows(tree);
  const { pinned, loose, groups, pages } = sidebarParts(tree);
  const heads = new Map([
    [pinned[0]?.id, 'Pinned'],
    [loose[0]?.id, groups.length > 0 ? 'Workspace' : 'Records'],
  ]);
  const first = edit.target?.kind === 'navigation' ? edit.target.first : undefined;
  const [linking, setLinking] = useState<{ readonly group?: string } | undefined>(
    first?.act === 'link' ? { group: first.group } : undefined,
  );
  const [picking, setPicking] = useState<NavEntry>();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const set = (next: readonly NavigationElement[]): void => {
    edit.changeNav(next);
  };
  const patch = (id: string, p: Partial<Record<'label' | 'icon' | 'hidden', NavigationElement['label'] | boolean>>): void => {
    set(
      els.map((e) =>
        e.id === id ? (Object.fromEntries(Object.entries({ ...e, ...p }).filter(([, v]) => v !== undefined)) as NavigationElement) : e,
      ),
    );
  };
  const onDragEnd = ({ active, over }: DragEndEvent): void => {
    if (over && over.id !== active.id) set(moveRow(els, rows, String(active.id), String(over.id)));
  };
  const newGroup = (from: readonly NavigationElement[], first?: string): void => {
    const next = addNav(from, { kind: 'folder', label: 'New group' }, 'group');
    const made = next.at(-1)?.id;
    set(first === undefined || made === undefined ? next : moveToGroup(next, sidebarRows(navigationTree(meta, next)), first, made));
  };
  const step = (row: NavEntry, by: 1 | -1): string | undefined => {
    const among = row.kind === 'folder' ? rows.filter((r) => r.kind === 'folder') : rows;
    return among[among.indexOf(row) + by]?.id;
  };
  return (
    <div className="flex h-full flex-col bg-night text-night-ink">
      <p className="px-4 pb-2 pt-4 text-xs leading-relaxed text-night-muted">
        Drag entries and groups into place, or move them from their menu.
      </p>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
            <ul aria-label="Your entries" className="flex flex-col gap-0.5">
              {rows.map((r) => (
                <EditRow
                  key={r.id}
                  row={r}
                  head={pinned.length > 0 || groups.length > 0 ? heads.get(r.id) : undefined}
                  renaming={first?.act === 'rename' && first.group === r.id}
                  named={els.find((e) => e.id === r.id)?.label}
                  groups={groups}
                  inside={groups.find((g) => g.children.some((c) => c.id === r.id))?.id}
                  up={step(r, -1)}
                  down={step(r, 1)}
                  onRename={(label) => {
                    patch(r.id, { label });
                  }}
                  onIcon={() => {
                    setPicking(r);
                  }}
                  onHide={() => {
                    patch(r.id, { hidden: r.hidden ? undefined : true });
                  }}
                  onMove={(over) => {
                    set(moveRow(els, rows, r.id, over));
                  }}
                  onGroup={(group) => {
                    set(moveToGroup(els, rows, r.id, group));
                  }}
                  onNewGroup={() => {
                    newGroup(els, r.id);
                  }}
                  onRemove={() => {
                    set(removeNav(els, r.id));
                  }}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className={ADD}
            onClick={() => {
              newGroup(els);
            }}
          >
            <FolderPlus aria-hidden />
            New group
          </Button>
          <AddEntry
            els={els}
            onAdd={set}
            onLink={() => {
              setLinking({});
            }}
          />
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="mt-1.5 h-8 justify-start rounded-lg px-2 font-normal text-night-ink/80 hover:bg-white/[0.06] hover:text-white"
          onClick={() => {
            set(suggestedNavigation(meta, els));
          }}
        >
          <WandSparkles aria-hidden />
          Use the suggested arrangement
        </Button>
        <p className="mt-5 px-2 pb-1 text-xs font-medium text-night-muted">Always in their own place</p>
        <ul aria-label="Pages of the platform" className="flex flex-col gap-0.5">
          {pages.map((p) => (
            <li
              key={p.id}
              className={cn(
                'flex h-8 items-center gap-2 rounded-lg px-2 pointer-coarse:h-11 text-[13.5px] text-night-ink/70',
                p.hidden && 'opacity-45',
              )}
            >
              <IconByName name={p.icon} className="size-4 shrink-0 text-night-muted" strokeWidth={1.8} />
              <span className="flex-1 truncate">{p.label}</span>
              <HideButton
                entry={p}
                onHide={() => {
                  patch(p.id, { hidden: p.hidden ? undefined : true });
                }}
              />
            </li>
          ))}
        </ul>
      </div>
      {picking ? (
        <IconDialog
          label={picking.label}
          value={picking.icon}
          onChoose={(icon) => {
            patch(picking.id, { icon });
          }}
          onClose={() => {
            setPicking(undefined);
          }}
        />
      ) : null}
      {linking !== undefined ? (
        <AddLinkDialog
          onClose={() => {
            setLinking(undefined);
          }}
          onAdd={(label, url) => {
            const next = addNav(els, { kind: 'link', label, url }, 'link');
            const made = next.at(-1)?.id;
            set(
              linking.group !== undefined && made !== undefined
                ? moveToGroup(next, sidebarRows(navigationTree(meta, next)), made, linking.group)
                : next,
            );
            setLinking(undefined);
          }}
        />
      ) : null}
    </div>
  );
}

const ADD =
  'h-8 justify-center rounded-lg border-dashed border-white/15 bg-transparent font-normal text-night-ink/80 hover:bg-white/[0.06] hover:text-white';

function HideButton({ entry, onHide }: { entry: NavEntry; onHide: () => void }): ReactElement {
  return (
    <button
      type="button"
      aria-label={entry.hidden ? `Show ${entry.label}` : `Hide ${entry.label}`}
      aria-pressed={entry.hidden}
      className={TOOL}
      onClick={onHide}
    >
      {entry.hidden ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
    </button>
  );
}

function EditRow({
  row,
  head,
  renaming,
  named,
  groups,
  inside,
  up,
  down,
  onRename,
  onIcon,
  onHide,
  onMove,
  onGroup,
  onNewGroup,
  onRemove,
}: {
  row: NavEntry;
  /** The name of the list it is the first of. */
  head: string | undefined;
  /** Opens with its name ready to change. */
  renaming: boolean;
  /** The name the sidebar gives it, if it is not its own. */
  named: string | undefined;
  groups: readonly NavEntry[];
  /** The group it is in. */
  inside: string | undefined;
  up: string | undefined;
  down: string | undefined;
  onRename: (label: string | undefined) => void;
  /** Choose another icon. */
  onIcon: () => void;
  onHide: () => void;
  onMove: (over: string) => void;
  onGroup: (group: string | undefined) => void;
  onNewGroup: () => void;
  onRemove: () => void;
}): ReactElement {
  const { setNodeRef, transform, transition, isDragging, attributes, listeners } = useSortable({ id: row.id });
  const isGroup = row.kind === 'folder';
  const mine = isCustom(row);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'relative flex h-8 items-center gap-1 rounded-lg pr-1 hover:bg-white/[0.04] pointer-coarse:h-11',
        isGroup && 'mt-3',
        head !== undefined && 'mt-9 first:mt-7',
        inside !== undefined && 'ml-3.5',
        isDragging && 'z-10 bg-night-raised shadow-lg',
      )}
    >
      {head !== undefined ? <span className="absolute -top-6 left-2 text-xs font-medium text-night-muted">{head}</span> : null}
      <button
        type="button"
        className="grid h-7 w-5 shrink-0 cursor-grab pointer-coarse:h-11 pointer-coarse:w-8 touch-none place-items-center rounded text-night-muted outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-night-accent/70"
        {...attributes}
        {...listeners}
        aria-label={`Move ${row.label}`}
      >
        <GripVertical aria-hidden className="size-4" />
      </button>
      <span className={cn('flex min-w-0 flex-1 items-center gap-2 text-[13.5px]', row.hidden && 'opacity-45')}>
        {isGroup ? null : (
          <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-white/[0.06] text-night-ink/75">
            <IconByName name={row.icon} className="size-4" strokeWidth={1.8} />
          </span>
        )}
        {mine ? (
          <RenameText
            value={row.label}
            label={row.label}
            startOpen={renaming}
            className={cn(
              'touch min-w-0 truncate hover:bg-white/[0.08]',
              isGroup ? 'text-xs font-semibold text-night-ink' : 'text-night-ink',
            )}
            onRename={onRename}
          />
        ) : (
          <span className="truncate px-1 text-night-ink/80">{row.label}</span>
        )}
      </span>
      <HideButton entry={row} onHide={onHide} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`More about ${row.label}`} className={TOOL}>
            <MoreHorizontal aria-hidden className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem
            disabled={up === undefined}
            onSelect={() => {
              if (up !== undefined) onMove(up);
            }}
          >
            <ArrowUp aria-hidden />
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={down === undefined}
            onSelect={() => {
              if (down !== undefined) onMove(down);
            }}
          >
            <ArrowDown aria-hidden />
            Move down
          </DropdownMenuItem>
          {isGroup ? null : (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Move to group</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                {groups
                  .filter((g) => g.id !== inside)
                  .map((g) => (
                    <DropdownMenuItem
                      key={g.id}
                      onSelect={() => {
                        onGroup(g.id);
                      }}
                    >
                      {g.label}
                    </DropdownMenuItem>
                  ))}
                {inside !== undefined ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      onGroup(undefined);
                    }}
                  >
                    No group
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={onNewGroup}>
                  <Plus aria-hidden />
                  New group
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuItem onSelect={onIcon}>
            <Shapes aria-hidden />
            Change icon
          </DropdownMenuItem>
          {row.added ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                <Trash2 aria-hidden />
                {isGroup ? 'Remove group, keep its entries' : 'Take out of the sidebar'}
              </DropdownMenuItem>
            </>
          ) : named !== undefined ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  onRename(undefined);
                }}
              >
                <RotateCcw aria-hidden />
                Use its own name
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** A web address, or a report, a saved view, or records kept inside others, that is not in the sidebar yet. */
function AddEntry({
  els,
  onAdd,
  onLink,
}: {
  els: readonly NavigationElement[];
  onAdd: (e: NavigationElement[]) => void;
  onLink: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const inNav = new Set(els.flatMap((e) => [e.view, e.screen].filter((x): x is string => x !== undefined)));
  const views = meta
    .objects()
    .flatMap((o) => meta.views(o.props.key).map((v) => ({ v, o })))
    .filter(({ v }) => !inNav.has(v.id));
  const screens = meta.screens().filter((s) => !inNav.has(s.id));
  const { objects, reports } = notInSidebar(meta, els);
  const all: readonly { readonly title: string; readonly entries: readonly NavigationElement[] }[] = [
    { title: 'Reports', entries: reports },
    { title: 'Records kept inside others', entries: objects },
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={ADD}>
          <Plus aria-hidden />
          Add
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
        <DropdownMenuItem onSelect={onLink}>Link to a web address</DropdownMenuItem>
        {all.map(({ title, entries }) =>
          entries.length > 0 ? (
            <DropdownMenuGroup key={title}>
              <DropdownMenuLabel>{title}</DropdownMenuLabel>
              {navigationTree(meta, entries).map((e) => (
                <DropdownMenuItem
                  key={e.id}
                  onSelect={() => {
                    const made = entries.find((x) => x.id === e.id);
                    if (made) onAdd(addNav(els, made, made.id));
                  }}
                >
                  <IconByName name={e.icon} strokeWidth={1.8} />
                  {e.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          ) : null,
        )}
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
