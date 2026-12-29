import type { NavigationElement } from '@ew/shared/contracts';
import type { WorkspaceMeta } from '../../../shared/metadata/metadata';
import { reportPath } from '../../../shared/metadata/report-path';
import type { MyAccess } from '../../../shared/workspace/workspace';

/** A sidebar entry ready to draw: where it goes, what it is called, what it shows. */
export interface NavEntry {
  readonly id: string;
  readonly kind: NavigationElement['kind'];
  readonly label: string;
  readonly icon: string;
  readonly hidden: boolean;
  /** In-app path below /w/<id>, or an https address for links; folders have none. */
  readonly to?: string;
  readonly external?: boolean;
  readonly object?: string;
  readonly screen?: string;
  readonly report?: string;
  readonly children: readonly NavEntry[];
}

type PageName = NonNullable<NavigationElement['page']>;

const PAGE: Readonly<Record<Exclude<PageName, 'home'>, { label: string; icon: string; to: string }>> = {
  approvals: { label: 'Approvals', icon: 'approvals', to: '/approvals' },
  // Older sidebars named the approvals page "inbox".
  inbox: { label: 'Approvals', icon: 'approvals', to: '/approvals' },
  reports: { label: 'Reports', icon: 'chart', to: '/reports' },
  workflows: { label: 'Workflows', icon: 'workflow', to: '/workflows' },
  builder: { label: 'Builder', icon: 'shapes', to: '/builder' },
  compose: { label: 'Build with AI', icon: 'sparkles', to: '/compose' },
  settings: { label: 'Settings', icon: 'settings', to: '/settings' },
};

/** The platform pages every sidebar ends with (spec workspace-start section 1). */
const PLATFORM_PAGES: readonly NavigationElement[] = [
  { id: 'approvals', kind: 'page', page: 'approvals' },
  { id: 'reports', kind: 'page', page: 'reports' },
  { id: 'runs', kind: 'page', page: 'workflows' },
];

/** "module:equipment-hire" as people read it: "Equipment hire". Nothing for what the workspace made itself. */
function moduleOf(definedBy: string | undefined): { readonly group: string; readonly label: string } | undefined {
  const key = /^module:(.+)$/.exec(definedBy ?? '')?.[1];
  if (key === undefined) return undefined;
  const words = key.replaceAll('-', ' ');
  return { group: `m_${key.replaceAll('-', '_')}`, label: words.charAt(0).toUpperCase() + words.slice(1) };
}

/**
 * The sidebar when nobody arranged it: every object people can open, every screen, every report
 * and shared dashboard, then Approvals, Reports and Workflows. A module's front report comes before
 * its records. When entries come from two modules or more, each module's are a group.
 */
export function defaultNavigation(meta: WorkspaceMeta): NavigationElement[] {
  const reports = meta.reports().map((r) => ({
    front: r.props.front === true,
    from: r.definedBy,
    el: { id: reportNavId(r.id), kind: 'report', report: r.id } satisfies NavigationElement,
  }));
  const own: { from: string; el: NavigationElement }[] = [
    ...reports.filter((r) => r.front),
    ...meta.objects().map((o) => ({
      from: o.definedBy,
      el: { id: `o_${o.props.key.replace('.', '_')}`, kind: 'object', object: o.props.key } satisfies NavigationElement,
    })),
    ...meta.screens().map((s) => ({
      from: s.definedBy,
      el: { id: `s_${s.id.slice('screen:'.length).replace('.', '_')}`, kind: 'screen', screen: s.id } satisfies NavigationElement,
    })),
    ...reports.filter((r) => !r.front),
  ];
  const groups = new Map(own.flatMap(({ from }) => [moduleOf(from)].flatMap((m) => (m ? [[m.group, m.label] as const] : []))));
  const grouped = groups.size > 1;
  const els: NavigationElement[] = [
    ...own.map(({ from, el }) => {
      const parent = grouped ? moduleOf(from)?.group : undefined;
      return parent === undefined ? el : { ...el, parent };
    }),
    ...(grouped ? [...groups].map<NavigationElement>(([id, label]) => ({ id, kind: 'folder', label })) : []),
    ...PLATFORM_PAGES,
  ];
  return els.map((e, i) => ({ ...e, position: i }));
}

const reportNavId = (id: string): string => `r_${id.slice('report:'.length).replace(/\./g, '_')}`;

/**
 * The sidebar's elements: the workspace's own, plus objects, screens, reports and platform pages
 * added since (at the end).
 */
export function navigationElements(meta: WorkspaceMeta): NavigationElement[] {
  const saved = meta.navigation()?.props.elements;
  if (saved === undefined) return defaultNavigation(meta);
  const known = new Set(saved.flatMap((e) => [e.object, e.screen, e.report].filter((x): x is string => x !== undefined)));
  const pages = new Set(saved.flatMap((e) => (e.page === 'inbox' ? ['approvals'] : e.page !== undefined ? [e.page] : [])));
  const extra = defaultNavigation(meta).filter(
    (e) =>
      (e.kind === 'object' && !known.has(e.object ?? '')) ||
      (e.kind === 'screen' && !known.has(e.screen ?? '')) ||
      (e.kind === 'report' && !known.has(e.report ?? '')) ||
      (e.kind === 'page' && !pages.has(e.page ?? '')),
  );
  const ids = new Set(saved.map((e) => e.id));
  const fresh = extra.filter((e) => !ids.has(e.id));
  // A module added since brings its group; one whose entries were arranged already just gets the new ones.
  const arranged = new Set(
    defaultNavigation(meta).flatMap((e) => (e.parent !== undefined && !fresh.some((f) => f.id === e.id) ? [e.parent] : [])),
  );
  const joins = (group: string): boolean => ids.has(group) || !arranged.has(group);
  const added = fresh.map(({ parent, ...e }): NavigationElement => (parent !== undefined && joins(parent) ? { ...e, parent } : e));
  const brought = defaultNavigation(meta).filter((e) => e.kind === 'folder' && !ids.has(e.id) && added.some((x) => x.parent === e.id));
  return [...saved, ...[...added, ...brought].map((e, i) => ({ ...e, position: saved.length + i }))];
}

/** Sidebar entries in order, folders holding their children. Objects and screens that are gone are left out. */
export function navigationTree(meta: WorkspaceMeta, elements: readonly NavigationElement[]): NavEntry[] {
  const entry = (e: NavigationElement): NavEntry | undefined => {
    const base = { id: e.id, kind: e.kind, hidden: e.hidden === true };
    switch (e.kind) {
      case 'page': {
        // The old Home page is gone; its entry stays in saved sidebars but is not drawn.
        if (e.page === undefined || e.page === 'home') return undefined;
        const p = PAGE[e.page];
        return { ...base, label: e.label ?? p.label, icon: e.icon ?? p.icon, to: p.to, children: [] };
      }
      case 'object': {
        const o = meta.object(e.object ?? '');
        if (!o) return undefined;
        return {
          ...base,
          label: e.label ?? o.props.labelPlural,
          icon: e.icon ?? o.props.icon ?? 'table',
          to: `/o/${o.props.key}`,
          object: o.props.key,
          children: [],
        };
      }
      case 'view': {
        const v = meta.component(e.view ?? '');
        const object = typeof v?.props['object'] === 'string' ? v.props['object'] : undefined;
        if (!v || object === undefined) return undefined;
        const name = typeof v.props['name'] === 'string' ? v.props['name'] : 'View';
        return {
          ...base,
          label: e.label ?? name,
          icon: e.icon ?? 'list',
          to: `/o/${object}?view=${encodeURIComponent(`ws:${v.id}`)}`,
          object,
          children: [],
        };
      }
      case 'screen': {
        const s = meta.screen(e.screen ?? '');
        if (!s) return undefined;
        return {
          ...base,
          label: e.label ?? s.props.name,
          icon: e.icon ?? s.props.icon ?? 'monitor',
          to: `/s/${s.id.slice('screen:'.length)}`,
          screen: s.id,
          children: [],
        };
      }
      case 'report': {
        const r = meta.report(e.report ?? '');
        if (!r) return undefined;
        return {
          ...base,
          label: e.label ?? r.props.name,
          icon: e.icon ?? r.props.icon ?? (r.props.kind === 'dashboard' ? 'dashboard' : 'chart'),
          to: reportPath(r),
          report: r.id,
          children: [],
        };
      }
      case 'link':
        return {
          ...base,
          label: e.label ?? e.url ?? 'Link',
          icon: e.icon ?? 'link',
          ...(e.url !== undefined ? { to: e.url } : {}),
          external: true,
          children: [],
        };
      case 'folder': {
        const inside = sorted(elements.filter((x) => x.parent === e.id))
          .map(entry)
          .filter((x): x is NavEntry => x !== undefined);
        return { ...base, label: e.label ?? 'Folder', icon: e.icon ?? 'folder', children: inside };
      }
    }
  };
  return sorted(elements.filter((e) => e.parent === undefined))
    .map(entry)
    .filter((x): x is NavEntry => x !== undefined);
}

function sorted(els: readonly NavigationElement[]): NavigationElement[] {
  return els
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.position ?? a.i) - (b.e.position ?? b.i) || a.i - b.i)
    .map(({ e }) => e);
}

/** The parts of the sidebar: the workspace's own entries, loose ones and then groups, and the platform's pages. */
export interface SidebarParts {
  readonly loose: readonly NavEntry[];
  readonly groups: readonly NavEntry[];
  /** Always in their own place, whatever folder an older sidebar kept them in. */
  readonly pages: readonly NavEntry[];
}

export function sidebarParts(tree: readonly NavEntry[]): SidebarParts {
  const isPage = (e: NavEntry): boolean => e.kind === 'page';
  return {
    loose: tree.filter((e) => !isPage(e) && e.kind !== 'folder'),
    groups: tree.filter((e) => e.kind === 'folder').map((g) => ({ ...g, children: g.children.filter((c) => !isPage(c)) })),
    pages: tree.flatMap((e) => (e.kind === 'folder' ? e.children : [e])).filter(isPage),
  };
}

/** Entries people made themselves can be renamed, given an icon and removed; the rest only arranged and hidden. */
export function isCustom(e: Pick<NavEntry, 'kind'>): boolean {
  return e.kind === 'folder' || e.kind === 'link' || e.kind === 'view';
}

/** The sidebar as one list to arrange: loose entries, then each group followed by its entries. */
export function sidebarRows(tree: readonly NavEntry[]): NavEntry[] {
  const { loose, groups } = sidebarParts(tree);
  return [...loose, ...groups.flatMap((g) => [g, ...g.children])];
}

/**
 * Move a row of that list to where another one is. An entry belongs to the group it lands under; a
 * group takes its entries along and lands before or after another group, never inside one.
 */
export function moveRow(elements: readonly NavigationElement[], rows: readonly NavEntry[], id: string, over: string): NavigationElement[] {
  const moved = rows.find((r) => r.id === id);
  const from = rows.findIndex((r) => r.id === id);
  const to = rows.findIndex((r) => r.id === over);
  if (!moved || to < 0 || from === to) return [...elements];
  const groupAt = (i: number): NavEntry | undefined => rows.slice(0, i + 1).findLast((r) => r.kind === 'folder');
  if (moved.kind === 'folder') {
    const groups = rows.filter((r) => r.kind === 'folder');
    const target = groupAt(to) ?? groups[0];
    const order = shifted(groups, groups.indexOf(moved), target ? groups.indexOf(target) : 0);
    return placed(elements, [
      ...rows.filter((r) => r.kind !== 'folder' && groupOf(rows, r) === undefined),
      ...order.flatMap((g) => [g, ...inside(rows, g)]),
    ]);
  }
  return placed(elements, shifted(rows, from, to));
}

/** Put an entry into a group, or into none, last. */
export function moveToGroup(
  elements: readonly NavigationElement[],
  rows: readonly NavEntry[],
  id: string,
  group: string | undefined,
): NavigationElement[] {
  const moved = rows.find((r) => r.id === id);
  if (!moved || moved.kind === 'folder') return [...elements];
  const rest = rows.filter((r) => r.id !== id);
  const header = rest.findIndex((r) => r.id === group);
  const after = header < 0 ? rest : rest.slice(header + 1);
  const next = after.findIndex((r) => r.kind === 'folder');
  const at = (header < 0 ? 0 : header + 1) + (next < 0 ? after.length : next);
  return placed(elements, [...rest.slice(0, at), moved, ...rest.slice(at)]);
}

const inside = (rows: readonly NavEntry[], group: NavEntry): NavEntry[] => rows.filter((r) => groupOf(rows, r) === group);

function groupOf(rows: readonly NavEntry[], row: NavEntry): NavEntry | undefined {
  return row.kind === 'folder' ? undefined : rows.slice(0, rows.indexOf(row)).findLast((r) => r.kind === 'folder');
}

function shifted(list: readonly NavEntry[], from: number, to: number): NavEntry[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/** The elements with the order and the groups that a list of rows shows. */
function placed(elements: readonly NavigationElement[], rows: readonly NavEntry[]): NavigationElement[] {
  const place = new Map<string, { readonly position: number; readonly parent: string | undefined }>();
  let group: string | undefined;
  rows.forEach((r, position) => {
    if (r.kind === 'folder') group = r.id;
    place.set(r.id, { position, parent: r.kind === 'folder' ? undefined : group });
  });
  return elements.map((e) => {
    const at = place.get(e.id);
    if (!at) return e;
    const { parent: _old, ...rest } = e;
    return { ...rest, position: at.position, ...(at.parent !== undefined ? { parent: at.parent } : {}) };
  });
}

/** Add an entry at the end of the top level, with a fresh id. */
export function addNav(elements: readonly NavigationElement[], e: Omit<NavigationElement, 'id'>, idHint: string): NavigationElement[] {
  const taken = new Set(elements.map((x) => x.id));
  let id = idHint;
  for (let n = 2; taken.has(id); n++) id = `${idHint}_${String(n)}`;
  const position = Math.max(-1, ...elements.filter((x) => x.parent === e.parent).map((x) => x.position ?? 0)) + 1;
  return [...elements, { ...e, id, position }];
}

/** Remove an entry; a group's entries stay, in no group. */
export function removeNav(elements: readonly NavigationElement[], id: string): NavigationElement[] {
  return elements
    .filter((e) => e.id !== id)
    .map((e) => {
      if (e.parent !== id) return e;
      const { parent: _gone, ...rest } = e;
      return rest;
    });
}

/**
 * The entries a person can use: records they may read, screens they can work on, and reports whose
 * figures they may see. A group nothing is left of goes too.
 */
export function openEntries(
  meta: WorkspaceMeta,
  entries: readonly NavEntry[],
  access: Pick<MyAccess, 'canRead' | 'canCreate'>,
): NavEntry[] {
  const reads = (object: string): boolean => access.canRead.includes(object);
  const opens = (e: NavEntry): boolean => {
    if (e.object !== undefined) return reads(e.object);
    if (e.screen !== undefined)
      return (meta.screen(e.screen)?.props.elements ?? []).every(
        (x) => reads(x.object) && (x.kind !== 'basket' || access.canCreate.includes(x.object)),
      );
    if (e.report !== undefined)
      return Object.values(meta.report(e.report)?.props.datasets ?? {}).every((d) => !('object' in d) || reads(d.object));
    return true;
  };
  return entries.flatMap((e) => {
    if (e.kind !== 'folder') return opens(e) ? [e] : [];
    const children = openEntries(meta, e.children, access);
    return children.length > 0 ? [{ ...e, children }] : [];
  });
}
