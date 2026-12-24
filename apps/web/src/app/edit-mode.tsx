import type { LayoutElement, NavigationElement } from '@ew/shared/contracts';
import { createContext, useCallback, useContext, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PageLayout } from '../domain/layout';
import { useSession } from './session';
import { useWorkspace } from './workspace';

/** What edit mode is changing: one record layout (for every object using it), or the sidebar. */
export type EditTarget =
  | { readonly kind: 'layout'; readonly layout: PageLayout; readonly object: string }
  | { readonly kind: 'navigation'; readonly elements: readonly NavigationElement[] };

interface EditModeValue {
  readonly target: EditTarget | undefined;
  /** The elements being edited, with every change so far. */
  readonly layoutDraft: readonly LayoutElement[] | undefined;
  readonly navDraft: readonly NavigationElement[] | undefined;
  readonly dirty: boolean;
  readonly canUndo: boolean;
  readonly saving: boolean;
  readonly error: unknown;
  start: (t: EditTarget) => void;
  changeLayout: (next: readonly LayoutElement[]) => void;
  changeNav: (next: readonly NavigationElement[]) => void;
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

  const start = useCallback((t: EditTarget) => {
    setTarget(t);
    setCurrent(t.kind === 'layout' ? { layout: t.layout.elements, name: t.layout.name } : { nav: t.elements });
    setPast([]);
    setError(undefined);
  }, []);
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

  const save = useCallback(async (): Promise<boolean> => {
    if (!target) return false;
    setSaving(true);
    setError(undefined);
    try {
      if (target.kind === 'layout') {
        const l = target.layout;
        const r = await api.command<{ version: number }>(ws, 'layouts.save', {
          id: l.id,
          expectedVersion: meta.version,
          props: { name: current.name ?? l.name, template: l.template, elements: current.layout ?? l.elements },
        });
        // A generated layout becomes the object's own once it is saved.
        if (l.generated) await api.command(ws, 'layouts.use', { object: target.object, layout: l.id, expectedVersion: r.version });
      } else {
        await api.command(ws, 'navigation.save', {
          id: 'navigation:workspace',
          expectedVersion: meta.version,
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
