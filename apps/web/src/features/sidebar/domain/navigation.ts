import type { NavigationElement } from '@ew/shared/contracts';
import type { WorkspaceMeta } from '../../../shared/metadata/metadata';
import { objectIcon, reportIcon } from '../../../shared/ui/own-icon';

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
  /** Somebody put it here: taking it away keeps it away. */
  readonly added: boolean;
  readonly children: readonly NavEntry[];
}

type PageName = NonNullable<NavigationElement['page']>;

const PAGE: Readonly<Record<Exclude<PageName, 'home'>, { label: string; icon: string; to: string }>> = {
  approvals: { label: 'Approvals', icon: 'approvals', to: '/approvals' },
  // Older sidebars named the approvals page "inbox".
  inbox: { label: 'Approvals', icon: 'approvals', to: '/approvals' },
  reports: { label: 'Reports', icon: 'chart', to: '/reports' },
  workflows: { label: 'Workflows', icon: 'workflow', to: '/workflows' },
  builder: { label: 'Builder', icon: 'shapes', to: '/settings/objects' },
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

/** The group an object asks to be in, whoever defined it. */
const askedGroup = (name: string): { readonly group: string; readonly label: string } => ({
  group: `g_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
  label: name,
});

/** What the workspace made itself comes first, then modules with a first screen of their own, then the others. */
function makers(meta: WorkspaceMeta): (from: string) => number {
  const fronts = meta.reports().filter((r) => r.props.front === true);
  const order = [...new Set(['tenant', ...[...fronts, ...meta.objects()].map((c) => c.definedBy)])];
  return (from) => (order.includes(from) ? order.indexOf(from) : order.length);
}

/**
 * The sidebar when nobody arranged it: every object people look for by itself, every screen, then
 * Approvals, Reports and Workflows. Lines and other parts are found in the record they belong to, and
 * reports on the Reports page, until someone puts them here; only a module's front report is here from
 * the start, before its records. Objects are in the group and the order they ask for. With entries from two
 * modules or more, each module's are a group too.
 */
export function defaultNavigation(meta: WorkspaceMeta): NavigationElement[] {
  const rank = makers(meta);
  const own: { from: string; asked?: string | undefined; at: number; el: NavigationElement }[] = [
    ...meta
      .reports()
      .filter((r) => r.props.front === true)
      .map((r) => ({ from: r.definedBy, at: -1, el: { id: reportNavId(r.id), kind: 'report', report: r.id } satisfies NavigationElement })),
    ...meta
      .objects()
      .filter((o) => o.props.listed ?? !meta.isPart(o.props.key))
      .map((o) => ({
        from: o.definedBy,
        asked: o.props.sidebar?.group,
        at: o.props.sidebar?.position ?? UNPLACED,
        el: { id: objectNavId(o.props.key), kind: 'object', object: o.props.key } satisfies NavigationElement,
      })),
    ...meta.screens().map((s) => ({
      from: s.definedBy,
      at: UNPLACED,
      el: { id: `s_${s.id.slice('screen:'.length).replace('.', '_')}`, kind: 'screen', screen: s.id } satisfies NavigationElement,
    })),
  ].sort((a, b) => rank(a.from) - rank(b.from) || a.at - b.at);
  const byModule = new Set(own.map(({ from }) => moduleOf(from)?.group).filter((g) => g !== undefined)).size > 1;
  const groupOfOwn = ({ from, asked }: (typeof own)[number]) =>
    asked !== undefined ? askedGroup(asked) : byModule ? moduleOf(from) : undefined;
  const groups = new Map(own.flatMap((o) => [groupOfOwn(o)].flatMap((g) => (g ? [[g.group, g.label] as const] : []))));
  const els: NavigationElement[] = [
    ...own.map((o) => {
      const parent = groupOfOwn(o)?.group;
      return parent === undefined ? o.el : { ...o.el, parent };
    }),
    ...[...groups].map<NavigationElement>(([id, label]) => ({ id, kind: 'folder', label })),
    ...PLATFORM_PAGES,
  ];
  return els.map((e, i) => ({ ...e, position: i }));
}

const UNPLACED = 1000;

/** The arrangement above for a sidebar that people arranged, with what they added to it: reports, links and saved views. */
export function suggestedNavigation(meta: WorkspaceMeta, elements: readonly NavigationElement[]): NavigationElement[] {
  const suggested = defaultNavigation(meta);
  const there = new Set(suggested.flatMap((e) => (e.report === undefined ? [e.id] : [e.id, e.report])));
  const kept = elements
    .filter((e) => (e.kind === 'report' || e.kind === 'link' || e.kind === 'view') && !there.has(e.id) && !there.has(e.report ?? ''))
    .map(({ parent: _old, ...e }): NavigationElement => e);
  return [...suggested, ...kept].map((e, position) => ({ ...e, position }));
}

const objectNavId = (key: string): string => `o_${key.replace('.', '_')}`;
const reportNavId = (id: string): string => `r_${id.slice('report:'.length).replace(/\./g, '_')}`;

const isLeadingReport = (e: NavigationElement): boolean => e.kind === 'report' && e.parent === undefined;

/** Whether a report is in the sidebar for people to see. */
export function isPinned(meta: WorkspaceMeta, report: string): boolean {
  return navigationElements(meta).some((e) => e.report === report && e.hidden !== true);
}

/** Pin a report: first in the sidebar, after the ones pinned before it. */
export function pinReport(elements: readonly NavigationElement[], report: string): NavigationElement[] {
  if (elements.some((e) => e.report === report))
    return elements.map((e) => {
      if (e.report !== report) return e;
      const { hidden: _was, ...rest } = e;
      return rest;
    });
  const all = sorted(elements);
  const next = all.findIndex((e) => !isLeadingReport(e));
  const at = next < 0 ? all.length : next;
  return [...all.slice(0, at), { id: reportNavId(report), kind: 'report' as const, report }, ...all.slice(at)].map((e, position) => ({
    ...e,
    position,
  }));
}

/** Take a report out of the sidebar; a module's front report would come back, so it is hidden. */
export function unpinReport(meta: WorkspaceMeta, elements: readonly NavigationElement[], report: string): NavigationElement[] {
  return meta.report(report)?.props.front === true
    ? elements.map((e) => (e.report === report ? { ...e, hidden: true } : e))
    : elements.filter((e) => e.report !== report);
}

/** What can be put in the sidebar and is not there: parts of other records, and reports. */
export function notInSidebar(
  meta: WorkspaceMeta,
  elements: readonly NavigationElement[],
): { readonly objects: readonly NavigationElement[]; readonly reports: readonly NavigationElement[] } {
  const there = new Set(elements.flatMap((e) => [e.object, e.report]));
  return {
    objects: meta
      .objects()
      .filter((o) => !there.has(o.props.key))
      .map((o) => ({ id: objectNavId(o.props.key), kind: 'object', object: o.props.key })),
    reports: meta
      .reports()
      .filter((r) => !there.has(r.id))
      .map((r) => ({ id: reportNavId(r.id), kind: 'report', report: r.id })),
  };
}

/**
 * The sidebar's elements: the workspace's own, plus objects, screens, front reports and platform
 * pages added since (at the end).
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

/** Sidebar entries in order, folders holding their children. Objects and screens that are gone or hidden are left out. */
export function navigationTree(meta: WorkspaceMeta, elements: readonly NavigationElement[]): NavEntry[] {
  const always = new Set(defaultNavigation(meta).flatMap((e) => [e.object, e.screen, e.report, e.page]));
  const entry = (e: NavigationElement): NavEntry | undefined => {
    const base = {
      id: e.id,
      kind: e.kind,
      hidden: e.hidden === true,
      added: isCustom(e) || !always.has(e.object ?? e.screen ?? e.report ?? e.page),
    };
    switch (e.kind) {
      case 'page': {
        // The old Home page is gone; its entry stays in saved sidebars but is not drawn.
        if (e.page === undefined || e.page === 'home') return undefined;
        const p = PAGE[e.page];
        return { ...base, label: e.label ?? p.label, icon: e.icon ?? p.icon, to: p.to, children: [] };
      }
      case 'object': {
        const o = meta.object(e.object ?? '');
        if (!o || o.props.hidden === true) return undefined;
        return {
          ...base,
          label: e.label ?? o.props.labelPlural,
          icon: e.icon ?? objectIcon(o.props, () => meta.fields(o.props.key).map((f) => f.props.type)),
          to: `/o/${o.props.key}`,
          object: o.props.key,
          children: [],
        };
      }
      case 'view': {
        const v = meta.component(e.view ?? '');
        const object = typeof v?.props['object'] === 'string' ? v.props['object'] : undefined;
        if (!v || object === undefined || meta.object(object)?.props.hidden === true) return undefined;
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
          children: [],
        };
      }
      case 'report': {
        const r = meta.report(e.report ?? '');
        if (!r) return undefined;
        return {
          ...base,
          label: e.label ?? r.props.name,
          icon: e.icon ?? reportIcon(r.props),
          to: `/r/${r.id.slice('report:'.length)}`,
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

/** The parts of the sidebar: pinned reports, the workspace's other entries, those in groups, and the platform's pages. */
export interface SidebarParts {
  /** Reports in no group. */
  readonly pinned: readonly NavEntry[];
  /** Everything else in no group. */
  readonly loose: readonly NavEntry[];
  readonly groups: readonly NavEntry[];
  /** Always in their own place, whatever folder an older sidebar kept them in. */
  readonly pages: readonly NavEntry[];
}

export function sidebarParts(tree: readonly NavEntry[]): SidebarParts {
  const isPage = (e: NavEntry): boolean => e.kind === 'page';
  return {
    pinned: tree.filter((e) => e.kind === 'report'),
    loose: tree.filter((e) => !isPage(e) && e.kind !== 'folder' && e.kind !== 'report'),
    groups: tree.filter((e) => e.kind === 'folder').map((g) => ({ ...g, children: g.children.filter((c) => !isPage(c)) })),
    pages: tree.flatMap((e) => (e.kind === 'folder' ? e.children : [e])).filter(isPage),
  };
}

/** Entries people made themselves can be renamed; the rest keep their own names. */
export function isCustom(e: Pick<NavEntry, 'kind'>): boolean {
  return e.kind === 'folder' || e.kind === 'link' || e.kind === 'view';
}

/** The sidebar as one list to arrange: pinned reports, entries in no group, then each group followed by its entries. */
export function sidebarRows(tree: readonly NavEntry[]): NavEntry[] {
  const { pinned, loose, groups } = sidebarParts(tree);
  return [...pinned, ...loose, ...groups.flatMap((g) => [g, ...g.children])];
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
