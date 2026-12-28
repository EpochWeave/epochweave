import type { LayoutElement, NavigationElement, ReportProps } from '@ew/shared/contracts';
import { createContext, useCallback, useContext, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { PageLayout } from '../metadata/layout';
import { useSession } from './session';
import { useWorkspace } from './workspace';

/** What edit mode is changing: one record layout (for every object using it), or the sidebar. */
export type EditTarget =
  | { readonly kind: 'layout'; readonly layout: PageLayout; readonly object: string }
  | {
      readonly kind: 'navigation';
      readonly elements: readonly NavigationElement[];
      /** The group a person came from, and what they want to do to it first. */
      readonly first?: { readonly group: string; readonly act: 'rename' | 'link' };
    }
  | { readonly kind: 'report'; readonly id: string; readonly props: ReportProps }
  /** A dashboard: the workspace's (id report:…) or your own (id mine:…), saved with dashboards.save. */
  | { readonly kind: 'dashboard'; readonly id: string; readonly props: ReportProps; readonly version: number; readonly shared: boolean };

interface EditModeValue {
  readonly target: EditTarget | undefined;
  /** The elements being edited, with every change so far. */
  readonly layoutDraft: readonly LayoutElement[] | undefined;
  readonly navDraft: readonly NavigationElement[] | undefined;
  /** The report being edited, with every change so far. */
  readonly reportDraft: ReportProps | undefined;
  readonly dirty: boolean;
  readonly canUndo: boolean;
  readonly saving: boolean;
  readonly error: unknown;
  start: (t: EditTarget) => void;
  changeLayout: (next: readonly LayoutElement[]) => void;
  changeNav: (next: readonly NavigationElement[]) => void;
  changeReport: (next: ReportProps) => void;
  /** Rename the layout itself. */
  rename: (name: string) => void;
  readonly name: string | undefined;
  undo: () => void;
  /** Leave edit mode, dropping changes. */
  cancel: () => void;
  save: () => Promise<boolean>;
}

const EditModeContext = createContext<EditModeValue | undefined>(undefined);

export function useEditMode(): EditModeValue {
  const v = useContext(EditModeContext);
  if (!v) throw new Error('useEditMode needs an EditModeProvider');
  return v;
}

interface Snapshot {
  readonly layout?: readonly LayoutElement[];
  readonly nav?: readonly NavigationElement[];
  readonly name?: string;
  readonly report?: ReportProps;
}

/**
 * Edit mode: the same screens, now changeable. Changes stay a draft (with undo) until saved; saving
 * goes through the change pipeline like every other metadata change (layouts.save, navigation.save).
 */
export function EditModeProvider({ children }: { children: ReactNode }): ReactElement {
  const { id: ws, meta } = useWorkspace();
  const { api } = useSession();
  const qc = useQueryClient();
  const [target, setTarget] = useState<EditTarget>();
  const [current, setCurrent] = useState<Snapshot>({});
  const [past, setPast] = useState<Snapshot[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>();
  const { pathname } = useLocation();
  const [startedAt, setStartedAt] = useState(pathname);

  const start = useCallback(
    (t: EditTarget) => {
      setTarget(t);
      setStartedAt(pathname);
      setCurrent(
        t.kind === 'layout'
          ? { layout: t.layout.elements, name: t.layout.name }
          : t.kind === 'report' || t.kind === 'dashboard'
            ? { report: t.props }
            : { nav: t.elements },
      );
      setPast([]);
      setError(undefined);
    },
    [pathname],
  );
  const push = useCallback(
    (next: Snapshot) => {
      setPast((p) => [...p, current].slice(-100));
      setCurrent(next);
    },
    [current],
  );
  const cancel = useCallback(() => {
    setTarget(undefined);
    setCurrent({});
    setPast([]);
    setError(undefined);
  }, []);
  // The sidebar is on every page; a layout or report is edited on its own page, and leaving that ends it.
  if (target !== undefined && target.kind !== 'navigation' && startedAt !== pathname) cancel();

  const save = useCallback(async (): Promise<boolean> => {
    if (!target) return false;
    setSaving(true);
    setError(undefined);
    try {
      let version = meta.version;
      if (target.kind === 'layout') {
        const l = target.layout;
        const layoutChanged = JSON.stringify(current.layout) !== JSON.stringify(l.elements) || (current.name ?? l.name) !== l.name;
        if (layoutChanged) {
          const r = await api.command<{ version: number }>(ws, 'layouts.save', {
            id: l.id,
            expectedVersion: version,
            props: { name: current.name ?? l.name, template: l.template, elements: current.layout ?? l.elements },
          });
          version = r.version;
          // A generated layout becomes the object's own once it is saved.
          if (l.generated)
            version = (
              await api.command<{ version: number }>(ws, 'layouts.use', { object: target.object, layout: l.id, expectedVersion: version })
            ).version;
        }
      }
      if (target.kind === 'report' && current.report && JSON.stringify(current.report) !== JSON.stringify(target.props)) {
        version = (
          await api.command<{ version: number }>(ws, 'reports.save', { id: target.id, expectedVersion: version, props: current.report })
        ).version;
      }
      if (target.kind === 'dashboard' && current.report && JSON.stringify(current.report) !== JSON.stringify(target.props)) {
        const r = await api.command<{ version: number }>(ws, 'dashboards.save', {
          id: target.id,
          version: target.version,
          props: current.report,
        });
        // A shared dashboard is metadata, so saving it moves the workspace's version on.
        if (target.shared) version = r.version;
      }
      if (target.kind === 'navigation' && JSON.stringify(current.nav) !== JSON.stringify(target.elements)) {
        await api.command(ws, 'navigation.save', {
          id: 'navigation:workspace',
          expectedVersion: version,
          props: { elements: current.nav ?? target.elements },
        });
      }
      await qc.invalidateQueries({ queryKey: [ws] });
      cancel();
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setSaving(false);
    }
  }, [api, ws, meta.version, target, current, qc, cancel]);

  const value = useMemo<EditModeValue>(
    () => ({
      target,
      layoutDraft: current.layout,
      navDraft: current.nav,
      reportDraft: current.report,
      name: current.name,
      dirty: past.length > 0,
      canUndo: past.length > 0,
      saving,
      error,
      start,
      changeLayout: (next) => {
        push({ ...current, layout: next });
      },
      changeNav: (next) => {
        push({ ...current, nav: next });
      },
      changeReport: (next) => {
        push({ ...current, report: next });
      },
      rename: (name) => {
        push({ ...current, name });
      },
      undo: () => {
        const prev = past.at(-1);
        if (!prev) return;
        setPast(past.slice(0, -1));
        setCurrent(prev);
      },
      cancel,
      save,
    }),
    [target, current, past, saving, error, start, push, cancel, save],
  );
  return <EditModeContext.Provider value={value}>{children}</EditModeContext.Provider>;
}
