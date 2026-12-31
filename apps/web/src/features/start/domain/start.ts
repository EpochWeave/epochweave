import type { WorkspaceMeta } from '../../../shared/metadata/metadata';
import { reportPath } from '../../../shared/metadata/report-path';
import { type NavEntry } from '../../sidebar';

const PAGES: Readonly<Record<string, string>> = { approvals: '/approvals', reports: '/reports', workflows: '/workflows' };

/**
 * Where a start page target opens (spec workspace-start section 4), or undefined when what it
 * names is gone. Targets are metadata ids (object:, view:, screen:, report:) or a platform page
 * (page:<name>).
 */
export function startPath(target: string, meta: WorkspaceMeta): string | undefined {
  const at = target.indexOf(':');
  const kind = target.slice(0, at);
  const rest = target.slice(at + 1);
  switch (kind) {
    case 'object':
      return meta.object(rest) ? `/o/${rest}` : undefined;
    case 'view': {
      const object = meta.component(target)?.props['object'];
      return typeof object === 'string' ? `/o/${object}?view=${encodeURIComponent(`ws:${target}`)}` : undefined;
    }
    case 'screen':
      return meta.screen(target) ? `/s/${rest}` : undefined;
    case 'report': {
      const r = meta.report(target);
      return r ? reportPath(r) : undefined;
    }
    case 'page':
      return PAGES[rest];
    default:
      return undefined;
  }
}

/** What a sidebar entry opens, as a start page target, when it can be one. */
export function entryTarget(e: NavEntry, meta: WorkspaceMeta): string | undefined {
  const to = e.to ?? '';
  if (e.external === true || to === '') return undefined;
  if (e.kind === 'object' && e.object !== undefined) return `object:${e.object}`;
  if (e.kind === 'view') {
    const view = new URLSearchParams(to.split('?')[1] ?? '').get('view');
    return view?.startsWith('ws:') === true ? view.slice(3) : undefined;
  }
  if (e.kind === 'screen') return `screen:${to.slice('/s/'.length)}`;
  if (e.kind === 'report') {
    const id = `report:${to.slice(3)}`;
    return meta.report(id) ? id : undefined;
  }
  if (e.kind === 'page') {
    const page = Object.entries(PAGES).find(([, path]) => path === to)?.[0];
    return page !== undefined ? `page:${page}` : undefined;
  }
  return undefined;
}

/**
 * Where the workspace opens: its start page, else the first sidebar entry that opens a page. A
 * start page that is gone, or hidden from this person's sidebar, falls through to that entry.
 */
export function resolveStart(meta: WorkspaceMeta, entries: readonly NavEntry[], target: string | undefined): string | undefined {
  const all = entries.flatMap((e) => (e.kind === 'folder' ? e.children : [e]));
  const visible = all.filter((e) => !e.hidden);
  const shown = new Set(visible.map((e) => (e.to ?? '').split('?')[0]));
  const path = target !== undefined && target !== '' ? startPath(target, meta) : undefined;
  // Platform pages, and reports nobody hid, need no sidebar entry; the rest must be shown there.
  const elsewhere = target?.startsWith('page:') === true || (target?.startsWith('report:') === true && !all.some((e) => e.to === path));
  if (path !== undefined && (elsewhere || shown.has(path.split('?')[0]))) return path;
  return visible.find((e) => e.to !== undefined && e.to !== '' && e.external !== true)?.to;
}
