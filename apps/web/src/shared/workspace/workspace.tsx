import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type UseQueryOptions,
  type UseQueryResult,
  type QueryFilters,
} from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactElement, type ReactNode } from 'react';
import { DEFAULT_WORKSPACE_SETTINGS, type UserPreferences, type WorkspaceSettingsDoc } from '@ew/shared/contracts';
import { WorkspaceMeta, type ResolvedMetadata } from '../metadata/metadata';
import { Appearance } from './appearance';
import { useSession } from './session';

export interface MyAccess {
  readonly capabilities: readonly string[];
  readonly canCreate: readonly string[];
  /** Objects you may read nothing of. */
  readonly closed?: readonly string[];
  /** Fields your role neither sees nor changes, by object. */
  readonly hidden?: Readonly<Record<string, readonly string[]>>;
}

/** The workspace's settings (ADR 0025), with its time zone also at the top. */
export type WorkspaceSettings = WorkspaceSettingsDoc & { readonly timeZone: string };

interface WorkspaceValue {
  readonly id: string;
  readonly meta: WorkspaceMeta;
  readonly access: MyAccess;
  readonly settings: WorkspaceSettings;
  /** Your own preferences; formats you leave unset follow the workspace. */
  readonly prefs: UserPreferences;
  readonly can: (capability: string) => boolean;
}

const WorkspaceContext = createContext<WorkspaceValue | undefined>(undefined);

interface ReadOptions<T> {
  readonly enabled?: boolean;
  readonly keepPrevious?: boolean;
  /** Refresh this often (ms); a function decides from the latest data, false to stop. */
  readonly every?: number | ((data: T | undefined) => number | false);
}

/** How a read is asked and kept: by workspace, command and input. */
function useReadQuery(): <T>(name: string, input: unknown, options: ReadOptions<T>) => UseQueryOptions<T> {
  const { api } = useSession();
  const id = useContext(WorkspaceIdContext);
  return <T,>(name: string, input: unknown, { enabled = true, keepPrevious, every }: ReadOptions<T>): UseQueryOptions<T> => ({
    queryKey: [id, name, input],
    queryFn: () => api.command<T>(id, name, input),
    enabled,
    // Keep showing the last answer while a changed question loads (counts that follow filters).
    ...(keepPrevious === true ? { placeholderData: keepPreviousData } : {}),
    // Badges (approvals, notifications) look again now and then while the page is open.
    ...(every !== undefined ? { refetchInterval: typeof every === 'function' ? (q) => every(q.state.data) : every } : {}),
  });
}

/** Run a read command of the current workspace, cached by name and input. */
export function useRead<T>(name: string, input: unknown = {}, options: ReadOptions<T> = {}): UseQueryResult<T> {
  return useQuery(useReadQuery()<T>(name, input, options));
}

/** Run a read command once for each input, such as one per page of a list. The answers there are, in order. */
export function useReads<T>(name: string, inputs: readonly unknown[], options: ReadOptions<T> = {}): readonly T[] {
  const query = useReadQuery();
  return useQueries({ queries: inputs.map((input) => query<T>(name, input, options)) }).flatMap((r) =>
    r.data !== undefined ? [r.data] : [],
  );
}

/** Ask every read of the workspace again, leaving alone those `except` names. */
export function useRefresh(): (except?: (input: unknown) => boolean) => void {
  const id = useContext(WorkspaceIdContext);
  const qc = useQueryClient();
  return useCallback(
    (except) => {
      const reads: QueryFilters = { queryKey: [id], ...(except !== undefined ? { predicate: (q) => !except(q.queryKey[2]) } : {}) };
      // A first read still under way may have been answered before the write, and refreshing alone would
      // keep that answer: stop it, so that it is asked again.
      void qc.cancelQueries(reads).then(() => qc.invalidateQueries(reads));
    },
    [id, qc],
  );
}

/**
 * Run a write command. Afterwards every cached read of the workspace is refreshed: a write can
 * change what many screens show (lists, counts, access), and reads are cheap. A write that deletes a
 * record names it in `gone`: reads about that record are left alone rather than asked again, since
 * the record no longer answers (its page is closing). `onPart` hears how far a command that takes a
 * while is.
 */
export function useWrite<I, T = unknown>(
  name: string,
  options: { gone?: (input: I) => string; onPart?: (part: Record<string, unknown>) => void } = {},
) {
  const { api } = useSession();
  const id = useContext(WorkspaceIdContext);
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: I) => (options.onPart ? api.liveCommand<T>(id, name, input, options.onPart) : api.command<T>(id, name, input)),
    // Refresh in the background: waiting would let the refresh remount the page before the
    // caller's own success handling (a confirmation, a navigation) runs.
    onSuccess: (_result, input) => {
      const gone = options.gone?.(input);
      refresh(gone !== undefined ? (asked) => about(asked, gone) : undefined);
    },
  });
}

/**
 * Run a command without refreshing the workspace's reads afterwards: for frequent saves that change
 * nothing else on screen, such as a workflow draft saved as someone types.
 */
export function useQuietCommand(): <T = unknown>(name: string, input: unknown) => Promise<T> {
  const { api } = useSession();
  const id = useContext(WorkspaceIdContext);
  return useCallback(<T,>(name: string, input: unknown) => api.command<T>(id, name, input), [api, id]);
}

/** Whether a read's input asks about one record. */
function about(input: unknown, recordId: string): boolean {
  return typeof input === 'object' && input !== null && (input as { id?: unknown }).id === recordId;
}

const WorkspaceIdContext = createContext<string>('');

/** Loads what every page needs (metadata, your access, settings) before drawing the workspace. */
export function WorkspaceProvider({
  id,
  children,
  fallback,
}: {
  id: string;
  children: ReactNode;
  fallback: (state: { error?: unknown }) => ReactElement;
}): ReactElement {
  return (
    <WorkspaceIdContext.Provider value={id}>
      <WorkspaceLoader id={id} fallback={fallback}>
        {children}
      </WorkspaceLoader>
    </WorkspaceIdContext.Provider>
  );
}

function WorkspaceLoader({
  id,
  children,
  fallback,
}: {
  id: string;
  children: ReactNode;
  fallback: (state: { error?: unknown }) => ReactElement;
}): ReactElement {
  const meta = useRead<ResolvedMetadata>('metadata.resolved');
  const access = useRead<MyAccess>('workspace.myAccess');
  const settings = useRead<WorkspaceSettings>('workspace.settings');
  // Preferences never hold the workspace up: without them the workspace's formats apply.
  const prefs = useRead<UserPreferences>('me.preferences');
  const value = useMemo<WorkspaceValue | undefined>(() => {
    if (!meta.data || !access.data || !settings.data) return undefined;
    const caps = new Set(access.data.capabilities);
    return {
      id,
      meta: new WorkspaceMeta(
        withoutHidden(
          meta.data,
          access.data.hidden ?? {},
          // Whoever builds the workspace arranges every object, also those they do not read.
          caps.has('manageMetadata') ? [] : (access.data.closed ?? []),
        ),
      ),
      access: access.data,
      settings: withDefaults(settings.data),
      prefs: prefs.data ?? { theme: 'system', notifyByEmail: true, quiet: [] },
      can: (c) => caps.has(c),
    };
  }, [id, meta.data, access.data, settings.data, prefs.data]);
  const error = meta.error ?? access.error ?? settings.error;
  if (!value) return fallback(error ? { error } : {});
  return (
    <WorkspaceContext.Provider value={value}>
      <Appearance settings={value.settings} prefs={value.prefs} />
      {children}
    </WorkspaceContext.Provider>
  );
}

/** The workspace without the fields kept from you, and with the objects closed to you hidden, so that no screen offers a place for them. */
function withoutHidden(
  meta: ResolvedMetadata,
  hidden: Readonly<Record<string, readonly string[]>>,
  closed: readonly string[],
): ResolvedMetadata {
  if (Object.keys(hidden).length === 0 && closed.length === 0) return meta;
  const isHidden = ({ type, props }: ResolvedMetadata['components'][number]): boolean =>
    type === 'field' &&
    typeof props['object'] === 'string' &&
    typeof props['key'] === 'string' &&
    hidden[props['object']]?.includes(props['key']) === true;
  const isClosed = ({ type, props }: ResolvedMetadata['components'][number]): boolean =>
    type === 'object' && typeof props['key'] === 'string' && closed.includes(props['key']);
  return {
    ...meta,
    components: meta.components.filter((c) => !isHidden(c)).map((c) => (isClosed(c) ? { ...c, props: { ...c.props, hidden: true } } : c)),
  };
}

/** Settings as an older server may send them (name and time zone only) filled with defaults. */
function withDefaults(s: WorkspaceSettings): WorkspaceSettings {
  const d = DEFAULT_WORKSPACE_SETTINGS;
  return {
    ...s,
    business: { ...d.business, ...s.business },
    locale: { ...d.locale, ...s.locale, timeZone: s.locale?.timeZone ?? s.timeZone },
    branding: { ...d.branding, ...s.branding },
    start: { ...d.start, ...s.start },
  };
}

export function useWorkspace(): WorkspaceValue {
  const w = useContext(WorkspaceContext);
  if (!w) throw new Error('useWorkspace needs a WorkspaceProvider');
  return w;
}
