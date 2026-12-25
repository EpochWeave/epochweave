import type { NavigationElement } from '@ew/shared/contracts';
import type { WorkspaceMeta } from './metadata';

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
  readonly children: readonly NavEntry[];
}

type PageName = NonNullable<NavigationElement['page']>;

const PAGE: Readonly<Record<Exclude<PageName, 'home'>, { label: string; icon: string; to: string }>> = {
  approvals: { label: 'Approvals', icon: 'approvals', to: '/approvals' },
  // Older sidebars named the approvals page "inbox".
  inbox: { label: 'Approvals', icon: 'approvals', to: '/approvals' },
  reports: { label: 'Reports', icon: 'chart', to: '/reports' },
  workflows: { label: 'Workflow runs', icon: 'workflow', to: '/runs' },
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

/** Where a report opens: dashboards on the dashboard page, others on the report page. */
export function reportPath(r: { id: string; props: { kind?: string } }): string {
  const key = r.id.slice('report:'.length);
  return r.props.kind === 'dashboard' ? `/d/${key}` : `/r/${key}`;
}

/**
 * The sidebar when nobody arranged it: every object people can open, every screen, every report
 * and shared dashboard, then Approvals, Reports and Workflow runs.
 */
export function defaultNavigation(meta: WorkspaceMeta): NavigationElement[] {
  const els: NavigationElement[] = [
    ...meta.objects().map<NavigationElement>((o) => ({ id: `o_${o.props.key.replace('.', '_')}`, kind: 'object', object: o.props.key })),
    ...meta
      .screens()
      .map<NavigationElement>((s) => ({ id: `s_${s.id.slice('screen:'.length).replace('.', '_')}`, kind: 'screen', screen: s.id })),
    ...meta.reports().map<NavigationElement>((r) => ({ id: reportNavId(r.id), kind: 'report', report: r.id })),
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
  return [...saved, ...extra.filter((e) => !ids.has(e.id)).map((e, i) => ({ ...e, position: saved.length + i }))];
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

/** Move an entry among its siblings (same parent); positions renumber. */
export function moveNav(elements: readonly NavigationElement[], id: string, to: number): NavigationElement[] {
  const me = elements.find((e) => e.id === id);
  if (!me) return [...elements];
  const siblings = sorted(elements.filter((e) => e.parent === me.parent));
  const from = siblings.findIndex((e) => e.id === id);
  const target = Math.max(0, Math.min(siblings.length - 1, to));
  if (from < 0 || from === target) return [...elements];
  const order = [...siblings];
  const [m] = order.splice(from, 1);
  if (m) order.splice(target, 0, m);
  const pos = new Map(order.map((e, i) => [e.id, i]));
  return elements.map((e) => (pos.has(e.id) ? { ...e, position: pos.get(e.id) ?? 0 } : e));
}

/** Put an entry in a folder (or back at the top level with undefined), last. */
export function moveNavInto(elements: readonly NavigationElement[], id: string, parent: string | undefined): NavigationElement[] {
  const last = elements.filter((e) => e.parent === parent && e.id !== id).length;
  return elements.map((e) => {
    if (e.id !== id) return e;
    const { parent: _old, ...rest } = e;
    return parent === undefined ? { ...rest, position: last } : { ...rest, parent, position: last };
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

/** Remove an entry; a folder's entries move to the top level. */
export function removeNav(elements: readonly NavigationElement[], id: string): NavigationElement[] {
  return elements.filter((e) => e.id !== id).map((e) => (e.parent === id ? (moveNavInto([e], e.id, undefined)[0] ?? e) : e));
}
