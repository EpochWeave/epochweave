import type { ViewProps } from '@ew/shared/contracts';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useRead, useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import { keyFromLabel } from '../../../shared/metadata/changes';
import { defaultView, fromProps, groupableFields, sameView, toProps, type ViewState } from './view-model';

interface ViewsList {
  readonly metadataVersion: number;
  readonly canManage: boolean;
  readonly workspace: readonly { id: string; props: ViewProps; definedBy: string }[];
  readonly personal: readonly { id: string; props: ViewProps; version: number }[];
}

/** A view people can pick. `key` is stable: "default", "ws:<component id>" or "me:<id>". */
export interface SavedView {
  readonly key: string;
  readonly visibility: 'default' | 'workspace' | 'personal';
  readonly name: string;
  readonly id?: string;
  readonly version?: number;
  readonly props?: ViewProps;
  /** You may save changes to it (rather than only save as a new view). */
  readonly editable: boolean;
  /** You may delete it. */
  readonly removable: boolean;
}

const remembered = (ws: string, object: string): string => `ew.view.${ws}.${object}`;
const recall = (k: string): string | null => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const remember = (k: string, v: string): void => {
  try {
    window.localStorage.setItem(k, v);
  } catch {
    // Without storage the choice lasts as long as the page.
  }
};

/**
 * The views of an object, the one you are looking at (from the URL, else the one you last used),
 * and its unsaved changes. Changes apply at once; Save keeps them, Reset drops them.
 */
export function useViews(object: string) {
  const { id: ws, meta } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const list = useRead<ViewsList>('views.list', { object });
  const save = useWrite<Record<string, unknown>, { id?: string }>('views.save');
  const remove = useWrite<Record<string, unknown>>('views.remove');
  const typeOf = useCallback((k: string) => meta.field(object, k)?.props.type, [meta, object]);

  const views = useMemo<SavedView[]>(() => {
    const d = list.data;
    const canManage = d?.canManage === true;
    const workspace = (d?.workspace ?? []).map<SavedView>((v) => ({
      key: `ws:${v.id}`,
      visibility: 'workspace',
      name: v.props.name,
      id: v.id,
      props: v.props,
      editable: canManage,
      removable: canManage,
    }));
    const personal = (d?.personal ?? []).map<SavedView>((v) => ({
      key: `me:${v.id}`,
      visibility: 'personal',
      name: v.props.name,
      id: v.id,
      version: v.version,
      props: v.props,
      editable: true,
      removable: true,
    }));
    // The default view exists even when nobody saved one; a workspace view named for it replaces it.
    const fallback: SavedView = {
      key: 'default',
      visibility: 'default',
      name: defaultView(meta, object).name,
      editable: false,
      removable: false,
    };
    return [...(workspace.length > 0 ? [] : [fallback]), ...workspace, ...personal];
  }, [list.data, meta, object]);

  const wanted = params.get('view') ?? recall(remembered(ws, object)) ?? '';
  const current = views.find((v) => v.key === wanted) ??
    views[0] ?? { key: 'default', visibility: 'default' as const, name: '', editable: false, removable: false };
  const saved = useMemo(() => fromProps(meta, object, current.props), [meta, object, current.props]);
  // Unsaved changes belong to the stored view they started from; switching views, or the view
  // changing underneath (saved elsewhere), drops them.
  const [draft, setDraft] = useState<{ key: string; base: ViewProps | undefined; state: ViewState } | undefined>();
  const state = draft?.key === current.key && draft.base === current.props ? draft.state : saved;

  const select = (key: string): void => {
    remember(remembered(ws, object), key);
    const next = new URLSearchParams(params);
    next.set('view', key);
    setParams(next, { replace: true });
  };

  const workspaceId = (name: string): string => `view:${object}.${keyFromLabel(name) || 'view'}-${crypto.randomUUID().slice(0, 8)}`;

  return {
    loading: list.isLoading,
    error: list.error ?? save.error ?? remove.error,
    busy: save.isPending || remove.isPending,
    canManage: list.data?.canManage === true,
    views,
    current,
    state,
    dirty: !sameView(state, saved),
    setState: (s: ViewState) => {
      setDraft({ key: current.key, base: current.props, state: s });
    },
    reset: () => {
      setDraft(undefined);
    },
    select,
    /** Keep the changes in the current view. */
    save: async (): Promise<void> => {
      const props = toProps(object, state, typeOf);
      if (current.visibility === 'personal' && current.id !== undefined)
        await save.mutateAsync({
          visibility: 'personal',
          id: current.id,
          ...(current.version !== undefined ? { version: current.version } : {}),
          props,
        });
      else if (current.visibility === 'workspace' && current.id !== undefined)
        await save.mutateAsync({ visibility: 'workspace', id: current.id, props, expectedVersion: list.data?.metadataVersion ?? 0 });
      setDraft(undefined);
    },
    /** Keep the current state as a new view, for you or for everyone. */
    saveAs: async (name: string, visibility: 'personal' | 'workspace', kind: 'table' | 'kanban' = state.kind): Promise<void> => {
      const groupBy = state.groupBy ?? groupableFields(meta, object)[0]?.props.key;
      const props = toProps(object, { ...state, name, kind, ...(kind === 'kanban' ? { groupBy } : {}) }, typeOf);
      if (visibility === 'personal') {
        const r = await save.mutateAsync({ visibility: 'personal', props });
        if (r.id !== undefined) select(`me:${r.id}`);
      } else {
        const id = workspaceId(name);
        await save.mutateAsync({ visibility: 'workspace', id, props, expectedVersion: list.data?.metadataVersion ?? 0 });
        select(`ws:${id}`);
      }
      setDraft(undefined);
    },
    /**
     * Change a stored view's name and kind (table or board). A board needs a field to group by:
     * the view's own, else the first that can group.
     */
    edit: async (view: SavedView, change: { name: string; kind: 'table' | 'kanban' }): Promise<void> => {
      if (!view.props || view.id === undefined) return;
      const groupBy = view.props.groupBy ?? groupableFields(meta, object)[0]?.props.key;
      const props: ViewProps = {
        ...view.props,
        name: change.name,
        kind: change.kind,
        ...(change.kind === 'kanban' && groupBy !== undefined ? { groupBy } : {}),
      };
      if (view.visibility === 'personal')
        await save.mutateAsync({
          visibility: 'personal',
          id: view.id,
          ...(view.version !== undefined ? { version: view.version } : {}),
          props,
        });
      else await save.mutateAsync({ visibility: 'workspace', id: view.id, props, expectedVersion: list.data?.metadataVersion ?? 0 });
    },
    remove: async (view: SavedView): Promise<void> => {
      if (view.id === undefined) return;
      if (view.visibility === 'personal') await remove.mutateAsync({ visibility: 'personal', id: view.id });
      else await remove.mutateAsync({ visibility: 'workspace', id: view.id, expectedVersion: list.data?.metadataVersion ?? 0 });
      if (view.key === current.key) select('default');
    },
  };
}

export type Views = ReturnType<typeof useViews>;
