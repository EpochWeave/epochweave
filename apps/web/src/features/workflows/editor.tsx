import type { ConnectionAbilities, WorkflowProps, WorkflowStep } from '@ew/shared/contracts';
import {
  ActionGroup,
  ActionItems,
  ActionMenu,
  Button,
  FormField,
  formatTime,
  Input,
  LedgerTable,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
  type ActionItem,
  Loading,
  BoxSkeleton,
  TextSkeleton,
} from '@ew/ui/components';
import { MoreHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { NavigationType, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router';
import { useApply } from '../../shared/metadata/apply';
import { ErrorNote, PageHeader } from '../../shared/ui/page';
import { CanvasPageLoading } from '../../shared/ui/page-loading';
import { useQuietCommand, useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { keyFromLabel, type ChangeOp } from '../../shared/metadata/changes';
import type { WorkflowInfo } from '../../shared/metadata/metadata';
import { asRun, stepPlaces, stepStatuses, type InspectedRun, type Rehearsed } from './domain/run-inspect';
import { RUN_LABEL, RUN_TONE, type RunRow } from './domain/runs';
import { newStep, newStepId, newTrigger, newWorkflow, newWorkflowId, STEP_LABEL, stepText } from './domain/workflows';
import { unfinishedStep } from './domain/unfinished';
import { changeStep, duplicateStep, findStep, insertStep, moveStep, neighbours, removeStep, type Place } from './domain/step-tree';
import { variablesAt } from './domain/variables';
import { WorkflowCanvas, type Selection } from './canvas';
import { TryAgain } from './try-again';
import { startsWith, TryDialog } from './try-it';
import { RunBar, RunStepPanel } from './run-view';
import { StepForm, TriggerForm } from './forms';
import { StepPanel, type PanelPick } from './step-panel';
import { formatMoment } from '../../shared/format/dates';
import { outputTypes, type AvailableConnector } from '../connectors';

interface Version {
  readonly version: number;
  readonly at: string;
  readonly title: string;
  readonly ops: readonly { op: string; id?: string; entry?: { id: string; op: string; props?: Record<string, unknown> } }[];
}

interface SavedDraft {
  readonly props: WorkflowProps;
  readonly savedAt: string;
}
type SaveState = { kind: 'saved'; at?: string } | { kind: 'saving' } | { kind: 'pending' } | { kind: 'failed' };

/**
 * A workflow's content, to compare: being on or off is live state, never part of a draft. The server gives the same
 * content back with its keys in another order, which is no difference.
 */
function content(w: WorkflowProps | undefined): string {
  if (w === undefined) return '';
  const { enabled: _e, ...rest } = w;
  return JSON.stringify(rest, (_, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** How long after the last change the draft is saved on its own. */
const AUTOSAVE_MS = 1000;

/**
 * A workflow on a canvas: the trigger and steps top to bottom, the selected one's settings beside
 * them, with its runs and versions. Changes are saved as a draft on the server as you edit (and
 * with Save or Ctrl+S); publishing is a checked metadata change, so it can be rolled back.
 */
export function WorkflowEditor(): ReactElement {
  const { workflowId = 'new' } = useParams();
  const { meta, can } = useWorkspace();
  const location = useLocation();
  const arrived = useNavigationType();
  // A new workflow's first save gives it an id; its editor carries on with the draft it had. The browser keeps that
  // draft with the page, so after a reload or going back it is an old one: then the saved draft is read.
  const state = arrived === NavigationType.Pop ? null : (location.state as { draft?: SavedDraft; editor?: string } | null);
  const carried = state?.draft;
  const isNew = workflowId === 'new';
  const draft = useRead<SavedDraft | null>(
    'workflows.draft',
    { workflow: workflowId },
    { enabled: !isNew && carried === undefined && can('manageMetadata') },
  );
  // What this page saved or published itself is newer than the draft it read when it opened.
  const [own, setOwn] = useState<{ workflow: string; draft: SavedDraft | null } | undefined>(undefined);
  const mine = own?.workflow === workflowId ? own : undefined;
  const onDraft = useCallback((workflow: string, latest: SavedDraft | null): void => {
    setOwn({ workflow, draft: latest });
  }, []);
  if (!isNew && carried === undefined && !mine && can('manageMetadata') && draft.isLoading) return <CanvasPageLoading />;
  // The first save of a new workflow changes its address, not its editor: the open step and the cursor stay.
  const editor = state?.editor ?? (isNew ? location.key : workflowId);
  // A new published version starts the editor afresh.
  return (
    <Editor
      key={`${editor}:${String(meta.version)}`}
      workflowId={isNew ? undefined : workflowId}
      saved={(mine ? mine.draft : (carried ?? draft.data)) ?? undefined}
      onDraft={onDraft}
    />
  );
}

function Editor({
  workflowId,
  saved,
  onDraft,
}: {
  workflowId: string | undefined;
  saved: SavedDraft | undefined;
  /** The draft as it now is, or none, for when the editor starts afresh. */
  onDraft: (workflow: string, draft: SavedDraft | null) => void;
}): ReactElement {
  const { id: workspace, meta, can, settings } = useWorkspace();
  const existing = workflowId === undefined ? undefined : (meta.component(workflowId) as WorkflowInfo | undefined);
  const published = useMemo(() => existing?.props ?? newWorkflow(meta), [existing, meta]);
  // A draft that matches what is published (as right after publishing) is no draft.
  const start = saved !== undefined && content(saved.props) !== content(existing?.props) ? saved : undefined;
  const [draft, setDraft] = useState<WorkflowProps>(() => (start ? { ...start.props, enabled: published.enabled } : published));
  const [selected, setSelected] = useState<Selection | undefined>({ kind: 'trigger' });
  const [tab, setTab] = useState('settings');
  // The run being looked at is in the address (?run=), so it can be shared (ADR 0041).
  const [params, setParams] = useSearchParams();
  const here = useLocation();
  const runId = params.get('run') ?? undefined;
  const setRunId = (id: string | undefined): void => {
    setParams(id !== undefined ? { run: id } : {}, { replace: true, state: here.state as unknown });
  };
  const [runPath, setRunPath] = useState<string>('trigger');
  // The step panel: where a picked step goes, or the trigger (ADR 0040).
  const [panel, setPanel] = useState<{ mode: 'step'; at: Place } | { mode: 'trigger' } | undefined>(undefined);
  const catalog = useRead<AvailableConnector[]>('connectors.catalog');
  const abilities = useRead<ConnectionAbilities[]>('connections.actions', {}, { enabled: can('useConnections') });
  const navigate = useNavigate();
  const toast = useToast();
  const { run, error, busy, confirm } = useApply();
  const startRun = useWrite<{ workflow: string }, { runId: string }>('workflows.start');
  const command = useQuietCommand();
  const editable = can('manageMetadata');
  /** Why it cannot be published yet, until it is tried again or changed. */
  const [notReady, setNotReady] = useState<{ step?: string; message: string; why: string } | undefined>(undefined);
  const attempt = useWrite<{ props: Omit<WorkflowProps, 'enabled'>; recordIds?: string[] }, Rehearsed>('workflows.try');
  const [tried, setTried] = useState<InspectedRun | undefined>(undefined);
  const [asking, setAsking] = useState(false);

  // Unpublished changes: anything differing from what is published, or a workflow never published.
  const changed = existing === undefined || content(draft) !== content(published);
  const [id, setId] = useState<string | undefined>(existing?.id ?? workflowId);
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'saved', ...(start ? { at: start.savedAt } : {}) });
  const lastSaved = useRef(content(start?.props ?? published));
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);

  /** Save the draft now (or drop it when it matches what is published). */
  const save = useCallback(async (): Promise<void> => {
    if (!editable) return;
    const { enabled: _e, ...w } = latest.current;
    const json = content(latest.current);
    if (json === lastSaved.current) {
      setSaveState((s) => (s.kind === 'pending' ? { kind: 'saved' } : s));
      return;
    }
    // A new workflow gets its id from its name on the first save.
    const target = id ?? newWorkflowId(meta, keyFromLabel(w.name));
    setSaveState({ kind: 'saving' });
    try {
      let at: string | undefined;
      if (existing && json === content(existing.props)) await command('workflows.discardDraft', { workflow: target });
      else at = (await command<{ savedAt: string }>('workflows.saveDraft', { workflow: target, props: w })).savedAt;
      lastSaved.current = json;
      setSaveState({ kind: 'saved', ...(at !== undefined ? { at } : {}) });
      onDraft(target, at !== undefined ? { props: { ...w }, savedAt: at } : null);
      if (id === undefined) {
        setId(target);
        void navigate(`/w/${workspace}/workflows/${target}`, {
          replace: true,
          state: { draft: { props: latest.current, savedAt: at ?? new Date().toISOString() } satisfies SavedDraft, editor: here.key },
        });
      }
    } catch {
      setSaveState({ kind: 'failed' });
    }
  }, [command, editable, existing, here.key, id, meta, navigate, onDraft, workspace]);

  // Autosave a moment after the last change.
  useEffect(() => {
    if (!editable || content(draft) === lastSaved.current) return;
    setSaveState((s) => (s.kind === 'saving' ? s : { kind: 'pending' }));
    const t = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => {
      clearTimeout(t);
    };
  }, [draft, editable, save]);
  // Leaving the page saves what is not saved yet.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(
    () => () => {
      void saveRef.current();
    },
    [],
  );
  // Ctrl+S or Cmd+S saves now.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [save]);

  // Running and waiting runs refresh on their own; finished ones stop asking.
  const detail = useRead<InspectedRun>(
    'workflows.run',
    { runId },
    { enabled: runId !== undefined, every: (r) => (r === undefined || r.status === 'running' || r.status === 'waiting' ? 2000 : false) },
  );
  const shown = tried ?? (runId !== undefined && detail.data?.id === runId ? detail.data : undefined);
  // Opening a run starts at the step that failed, else at the trigger.
  const [openedRun, setOpenedRun] = useState<string | undefined>(undefined);
  if (shown && openedRun !== shown.id) {
    setOpenedRun(shown.id);
    setRunPath(shown.error?.step ?? 'trigger');
    setTab('run');
  }
  // A run watched live that fails moves to the failed step, unless you have picked another.
  const [failedSeen, setFailedSeen] = useState<string | undefined>(undefined);
  if (shown?.error?.step !== undefined && failedSeen !== shown.id) {
    setFailedSeen(shown.id);
    if (runPath === 'trigger') setRunPath(shown.error.step);
  }
  const statuses = useMemo(() => (shown ? stepStatuses(shown) : undefined), [shown]);
  const runWorkflow = shown?.definition;
  const places = useMemo(() => (statuses ? stepPlaces(statuses) : undefined), [statuses]);
  const byStep = useMemo(() => (places ? new Map([...places].map(([id, p]) => [id, p.status])) : undefined), [places]);
  const runSelection: Selection | undefined =
    shown && runWorkflow
      ? runPath === 'trigger'
        ? { kind: 'trigger' }
        : { kind: 'step', id: runPath.slice(runPath.lastIndexOf('/') + 1) }
      : undefined;

  if (workflowId !== undefined && !existing && saved === undefined)
    return <ErrorNote error={new Error(`There is no workflow ${workflowId}`)} />;

  /** What is still to be said is pointed at, in the words of its form. */
  const finished = (why: string): boolean => {
    const open = unfinishedStep(meta, draft);
    setNotReady(open ? { ...open, why } : undefined);
    if (!open) return true;
    setSelected(open.step === undefined ? { kind: 'trigger' } : { kind: 'step', id: open.step });
    setTab('settings');
    return false;
  };
  const tryOn = (record?: string): void => {
    const { enabled: _e, ...props } = draft;
    attempt.mutate(
      { props, ...(record !== undefined ? { recordIds: [record] } : {}) },
      {
        onSuccess: (r) => {
          setAsking(false);
          setRunId(undefined);
          setTried(asRun(r));
        },
      },
    );
  };
  const tryIt = (): void => {
    if (!finished('It cannot be tried yet.')) return;
    attempt.reset();
    if (startsWith(draft.trigger) !== undefined) setAsking(true);
    else tryOn();
  };
  const publish = (): void => {
    if (!finished('Not published yet.')) return;
    const target = existing?.id ?? id ?? newWorkflowId(meta, keyFromLabel(draft.name));
    const props = { ...draft, enabled: existing ? existing.props.enabled !== false : true } as unknown as Record<string, unknown>;
    // The editor starts afresh with the new version; if it is refused, this is still the newest draft.
    onDraft(target, { props: draft, savedAt: new Date().toISOString() });
    const op: ChangeOp =
      existing && existing.definedBy !== 'tenant'
        ? { op: 'upsertEntry', entry: { op: 'patch', id: target, props } }
        : { op: 'upsertEntry', entry: { op: 'define', id: target, type: 'workflow', props } };
    run(`${existing ? 'Change' : 'Add'} workflow ${draft.name}`, [op], () => {
      lastSaved.current = content(draft);
      void command('workflows.discardDraft', { workflow: target }).catch(() => undefined);
      toast({ tone: 'settled', message: `Published ${draft.name}` });
      if (!existing) void navigate(`/w/${workspace}/workflows/${target}`, { replace: true });
    });
  };
  const discard = (): void => {
    if (!existing) return;
    lastSaved.current = content(published);
    onDraft(existing.id, null);
    setDraft(published);
    setSaveState({ kind: 'saved' });
    void command('workflows.discardDraft', { workflow: existing.id }).then(
      () => {
        toast({ tone: 'neutral', message: 'Changes discarded' });
      },
      () => {
        setSaveState({ kind: 'failed' });
      },
    );
  };
  const duplicate = (): void => {
    const name = `Copy of ${draft.name}`;
    const target = newWorkflowId(meta, keyFromLabel(name));
    const { enabled: _e, ...props } = { ...draft, name };
    void command<{ savedAt: string }>('workflows.saveDraft', { workflow: target, props }).then(
      (r) => {
        toast({ tone: 'settled', message: `Made ${name}: publish it to use it` });
        void navigate(`/w/${workspace}/workflows/${target}`, {
          state: { draft: { props: { ...draft, name }, savedAt: r.savedAt } satisfies SavedDraft },
        });
      },
      () => {
        setSaveState({ kind: 'failed' });
      },
    );
  };
  const deleteDraft = (): void => {
    if (existing || id === undefined) return;
    lastSaved.current = content(draft);
    void command('workflows.discardDraft', { workflow: id }).then(() => {
      toast({ tone: 'neutral', message: `Deleted the draft ${draft.name}` });
      void navigate(`/w/${workspace}/workflows`);
    });
  };
  const toggle = (): void => {
    if (!existing) return;
    const enabled = existing.props.enabled === false;
    const props = { ...existing.props, enabled } as unknown as Record<string, unknown>;
    run(`${enabled ? 'Turn on' : 'Turn off'} workflow ${existing.props.name}`, [
      {
        op: 'upsertEntry',
        entry:
          existing.definedBy === 'tenant'
            ? { op: 'define', id: existing.id, type: 'workflow', props }
            : { op: 'patch', id: existing.id, props: { enabled } },
      },
    ]);
  };
  const remove = (): void => {
    if (!existing || existing.definedBy !== 'tenant') return;
    run(`Remove workflow ${existing.props.name}`, [{ op: 'removeEntry', id: existing.id }], () => {
      lastSaved.current = content(draft);
      void command('workflows.discardDraft', { workflow: existing.id }).catch(() => undefined);
      void navigate(`/w/${workspace}/workflows`);
    });
  };
  const place = (at: Place, step: WorkflowStep): void => {
    let next: WorkflowProps = { ...draft, steps: insertStep(draft.steps, at, step) };
    // A repeat is most often about what was just found.
    const found = step.type === 'iterator' ? variablesAt(meta, next, step.id).findLast((v) => v.items !== undefined) : undefined;
    if (found) next = { ...next, steps: changeStep(next.steps, step.id, { ...step, over: { $formula: found.path } }) };
    if (step.type === 'recordUpdate' || step.type === 'recordTransition' || step.type === 'recordDelete') {
      // It is about the record at hand: the item of a repeat, the one that started it, or one made before.
      const own = variablesAt(meta, next, step.id).find((v) => v.object !== undefined && v.path.endsWith('.id'));
      const about = { ...step, ...(own ? { object: own.object } : {}), record: { $formula: own?.path ?? '' } };
      next = { ...next, steps: changeStep(next.steps, step.id, about) };
    }
    setDraft(next);
    setSelected({ kind: 'step', id: step.id });
    setTab('settings');
  };
  const pickFromPanel = (p: PanelPick): void => {
    const firstConnection = (key: string) => (abilities.data ?? []).find((a) => a.connector.key === key)?.connection ?? '';
    if (p.kind === 'builtinTrigger' || p.kind === 'trigger') {
      const trigger =
        p.kind === 'builtinTrigger'
          ? newTrigger(meta, p.type)
          : {
              type: 'connector' as const,
              connection: firstConnection(p.app.definition.key),
              connector: p.app.definition.key,
              version: p.app.definition.version,
              trigger: p.trigger.key,
              fields: outputTypes(p.trigger.output),
            };
      setDraft({ ...draft, trigger });
      setSelected({ kind: 'trigger' });
      setTab('settings');
      return;
    }
    const at: Place = panel?.mode === 'step' ? panel.at : { block: 'workflow', index: draft.steps.length };
    if (p.kind === 'builtin') {
      place(at, newStep(meta, draft.steps, p.type, draft.trigger));
      return;
    }
    const outputs = outputTypes(p.action.output?.fields ?? []);
    const step: WorkflowStep = {
      id: newStepId(draft.steps, 'connectorAction'),
      type: 'connectorAction',
      connection: firstConnection(p.app.definition.key),
      connector: p.app.definition.key,
      version: p.app.definition.version,
      action: p.action.key,
      input: {},
      ...(Object.keys(outputs).length > 0 ? { outputs } : {}),
    };
    place(at, step);
  };
  const status = existing === undefined ? 'Not published' : existing.props.enabled === false ? 'Off' : 'Active';
  const step = selected?.kind === 'step' ? findStep(draft.steps, selected.id) : undefined;
  const stepActions = (of: WorkflowStep): ActionItem[] => {
    const { before, after } = neighbours(draft.steps, of.id);
    const move = (by: -1 | 1) => () => {
      setDraft({ ...draft, steps: moveStep(draft.steps, of.id, by) });
    };
    return [
      { label: 'Move up', disabled: !before, onSelect: move(-1) },
      { label: 'Move down', disabled: !after, onSelect: move(1) },
      {
        label: 'Duplicate step',
        onSelect: () => {
          const made = duplicateStep(draft.steps, of.id);
          if (!made) return;
          setDraft({ ...draft, steps: made.steps });
          setSelected({ kind: 'step', id: made.copy });
        },
      },
      {
        label: 'Remove this step',
        separated: true,
        danger: true,
        onSelect: () => {
          setDraft({ ...draft, steps: removeStep(draft.steps, of.id) });
          setSelected({ kind: 'trigger' });
        },
      },
    ];
  };
  const savedText =
    saveState.kind === 'saving'
      ? 'Saving…'
      : saveState.kind === 'pending'
        ? 'Unsaved changes'
        : saveState.kind === 'failed'
          ? 'Not saved'
          : !changed
            ? existing
              ? 'Published'
              : ''
            : saveState.at !== undefined
              ? `Draft saved ${formatTime(new Date(saveState.at), settings.timeZone)}`
              : 'Draft saved';
  const canTest = existing !== undefined && existing.props.trigger.type === 'manual' && existing.props.trigger.object === undefined;
  const cannotTest = startRun.isPending || changed;
  const testNote = changed ? 'Publish first: a test run uses the published workflow' : undefined;
  const test = (): void => {
    if (!existing) return;
    startRun.mutate(
      { workflow: existing.id },
      {
        onSuccess: (r) => {
          toast({ tone: 'settled', message: 'Started' });
          setRunId(r.runId);
          setTab('run');
        },
      },
    );
  };
  const menu = [
    {
      label: 'Save now (Ctrl+S)',
      disabled: saveState.kind === 'saved' || saveState.kind === 'saving',
      onSelect: () => void save(),
    },
    ...(existing && changed ? [{ label: 'Discard changes', onSelect: discard }] : []),
    ...(existing
      ? [{ label: existing.props.enabled === false ? 'Turn on' : 'Turn off', separated: true, disabled: busy, onSelect: toggle }]
      : []),
    { label: 'Duplicate', ...(existing ? {} : { separated: true }), onSelect: duplicate },
    ...(existing?.definedBy === 'tenant' ? [{ label: 'Remove workflow', separated: true, danger: true, onSelect: remove }] : []),
    ...(!existing && id !== undefined ? [{ label: 'Delete draft', separated: true, danger: true, onSelect: deleteDraft }] : []),
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title={
          <Input
            aria-label="Workflow name"
            className="-my-0.5 h-9 w-full max-w-md text-xl font-semibold pointer-coarse:-my-1.5"
            value={draft.name}
            disabled={!editable}
            onChange={(e) => {
              setDraft({ ...draft, name: e.target.value });
            }}
          />
        }
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusBadge tone={status === 'Active' ? 'settled' : status === 'Off' ? 'neutral' : 'thread'}>{status}</StatusBadge>
            {changed && existing ? <StatusBadge tone="attention">Unpublished changes</StatusBadge> : null}
            {editable && savedText !== '' ? (
              saveState.kind === 'failed' ? (
                <button type="button" className="text-refused hover:underline" onClick={() => void save()}>
                  Not saved: try again
                </button>
              ) : (
                <span role="status">{savedText}</span>
              )
            ) : null}
          </span>
        }
        actions={
          <ActionGroup
            label="Workflow actions"
            menuLabel="More workflow actions"
            main={
              editable
                ? { label: changed || !existing ? 'Publish' : 'Published', disabled: !changed || busy, onSelect: publish }
                : undefined
            }
            menu={editable ? <ActionItems items={menu} /> : undefined}
          >
            {editable && tried === undefined ? (
              <Button size="lg" variant="outline" disabled={attempt.isPending} onClick={tryIt}>
                {attempt.isPending && !asking ? 'Trying' : 'Try it'}
              </Button>
            ) : null}
            {canTest ? (
              <Button size="lg" variant="outline" disabled={cannotTest} title={testNote} onClick={test}>
                Run now
              </Button>
            ) : null}
          </ActionGroup>
        }
      />
      {notReady && unfinishedStep(meta, draft)?.message === notReady.message ? (
        <p role="alert" className="mx-6 mt-3 rounded-lg bg-attention-soft px-3 py-2 text-sm text-attention">
          {notReady.why} {notReady.message}
        </p>
      ) : null}
      {error || startRun.error || (attempt.error && !asking) ? (
        <div className="px-6 pt-3">
          <ErrorNote error={error ?? startRun.error ?? attempt.error} />
        </div>
      ) : null}
      {confirm}
      {asking ? (
        <TryDialog
          object={startsWith(draft.trigger) ?? ''}
          busy={attempt.isPending}
          {...(attempt.error ? { error: <ErrorNote error={attempt.error} /> } : {})}
          onTry={tryOn}
          onClose={() => {
            setAsking(false);
            attempt.reset();
          }}
        />
      ) : null}
      <StepPanel
        open={panel !== undefined}
        mode={panel?.mode ?? 'step'}
        apps={catalog.data ?? []}
        abilities={abilities.data ?? []}
        onOpenChange={(o) => {
          if (!o) setPanel(undefined);
        }}
        onPick={pickFromPanel}
      />
      {/* Below a laptop's width the steps come first and what is set for them follows. */}
      <div className="grid min-h-0 flex-1 grid-cols-1 content-start border-t border-rule max-lg:overflow-auto lg:grid-cols-[minmax(0,1fr)_26rem] lg:content-stretch">
        <div className="min-h-0 overflow-auto max-lg:max-h-[45dvh]">
          {shown ? (
            <RunBar
              run={shown}
              onClose={() => {
                setTried(undefined);
                setRunId(undefined);
                setTab('settings');
              }}
            />
          ) : null}
          {runId !== undefined && detail.isLoading ? (
            <Loading label="Opening the run" className="flex h-[45px] items-center gap-3 border-b border-rule bg-sunken px-4 text-sm">
              <BoxSkeleton className="h-5 w-20 rounded-sm" />
              <TextSkeleton className="w-52" />
            </Loading>
          ) : null}
          <WorkflowCanvas
            workflow={runWorkflow ?? draft}
            selected={runSelection ?? selected}
            readOnly={!editable || runWorkflow !== undefined}
            {...(byStep ? { statuses: byStep } : {})}
            onSelect={(s) => {
              if (shown && runWorkflow) {
                const to = s.kind === 'trigger' ? 'trigger' : places?.get(s.id)?.path;
                if (to !== undefined) setRunPath(to);
                setTab('run');
                return;
              }
              setSelected(s);
              setTab('settings');
            }}
            apps={catalog.data ?? []}
            onAdd={(at) => {
              setPanel({ mode: 'step', at });
            }}
          />
        </div>
        <aside className="min-h-0 border-rule bg-background max-lg:border-t lg:overflow-auto lg:border-l">
          <Tabs value={tab} onValueChange={setTab} className="px-4 pt-3">
            <TabsList variant="line" aria-label="Workflow panel">
              {shown ? <TabsTrigger value="run">{shown.tried ? 'This try' : 'This run'}</TabsTrigger> : null}
              <TabsTrigger value="settings">Settings</TabsTrigger>
              <TabsTrigger value="runs" disabled={!existing}>
                Runs
              </TabsTrigger>
              <TabsTrigger value="versions" disabled={!existing}>
                Versions
              </TabsTrigger>
            </TabsList>
            {shown && statuses ? (
              <TabsContent value="run">
                <RunStepPanel run={shown} path={runPath} statuses={statuses} onSelect={setRunPath} />
              </TabsContent>
            ) : null}
            <TabsContent value="settings" className="py-4">
              {selected?.kind === 'trigger' ? (
                <div className="flex flex-col gap-6">
                  <TriggerForm
                    trigger={draft.trigger}
                    variables={variablesAt(meta, draft)}
                    {...(editable
                      ? {
                          onChoose: () => {
                            setPanel({ mode: 'trigger' });
                          },
                        }
                      : {})}
                    onChange={(trigger) => {
                      setDraft({ ...draft, trigger });
                    }}
                  />
                  {existing?.props.trigger.type === 'webhook' ? <Webhook workflow={existing} /> : null}
                  {existing?.props.trigger.type === 'connector' ? <ConnectorHook workflow={existing} /> : null}
                </div>
              ) : step && selected?.kind === 'step' ? (
                <div className="flex flex-col gap-4" key={step.id}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">{STEP_LABEL[step.type]}</p>
                    {editable ? (
                      <ActionMenu
                        label="Step actions"
                        items={stepActions(step)}
                        trigger={
                          <Button variant="ghost" size="icon-sm">
                            <MoreHorizontal aria-hidden />
                          </Button>
                        }
                      />
                    ) : null}
                  </div>
                  <FormField label="Step name" hint="Shown on the canvas and where its data is picked">
                    {(p) => (
                      <Input
                        {...p}
                        value={step.name ?? ''}
                        maxLength={120}
                        placeholder={stepText(meta, step)}
                        onChange={(e) => {
                          const { name: _n, ...rest } = step;
                          const named = e.target.value === '' ? (rest as WorkflowStep) : { ...step, name: e.target.value };
                          setDraft({ ...draft, steps: changeStep(draft.steps, step.id, named) });
                        }}
                      />
                    )}
                  </FormField>
                  <StepForm
                    step={step}
                    variables={variablesAt(meta, draft, step.id)}
                    onChange={(s) => {
                      setDraft({ ...draft, steps: changeStep(draft.steps, step.id, s) });
                      // A step edited as JSON may be given another id.
                      if (s.id !== step.id) setSelected({ kind: 'step', id: s.id });
                    }}
                  />
                </div>
              ) : (
                <p className="text-sm text-ink-muted">Select the trigger or a step to change it.</p>
              )}
            </TabsContent>
            <TabsContent value="runs" className="py-4">
              {existing ? (
                <RunsPanel
                  workflow={existing.id}
                  selected={runId}
                  onSelect={(id) => {
                    setTried(undefined);
                    setRunId(id);
                    if (id !== undefined) setTab('run');
                  }}
                />
              ) : null}
            </TabsContent>
            <TabsContent value="versions" className="py-4">
              {existing ? (
                <VersionsPanel
                  workflow={existing.id}
                  onRestore={(props) => {
                    setDraft(props);
                    setTab('settings');
                    toast({ tone: 'neutral', message: 'Restored into the draft: publish it to use it' });
                  }}
                />
              ) : null}
            </TabsContent>
          </Tabs>
        </aside>
      </div>
    </div>
  );
}

/** Runs of this workflow; choosing one marks its steps on the canvas. */
function RunsPanel({
  workflow,
  selected,
  onSelect,
}: {
  workflow: string;
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
}): ReactElement {
  const { settings } = useWorkspace();
  const runs = useRead<RunRow[]>('workflows.runs', { workflow, limit: 50 });
  const cancel = useWrite<{ runId: string }>('workflows.cancel');
  const when = (at: string): string => formatMoment(at, settings.timeZone);
  return (
    <div className="flex flex-col gap-3">
      {runs.error || cancel.error ? <ErrorNote error={runs.error ?? cancel.error} /> : null}
      {selected !== undefined ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => {
            onSelect(undefined);
          }}
        >
          Stop showing the run on the canvas
        </Button>
      ) : null}
      <LedgerTable
        caption="Runs of this workflow"
        rows={runs.data ?? []}
        rowKey={(r) => r.id}
        loading={runs.isLoading}
        empty="It has not run yet."
        columns={[
          {
            key: 'status',
            label: 'Status',
            skeleton: <BoxSkeleton className="h-5 w-20 rounded-sm" />,
            render: (r) => (
              <button
                type="button"
                className="text-left underline-offset-2 hover:underline"
                aria-pressed={r.id === selected}
                onClick={() => {
                  onSelect(r.id);
                }}
              >
                <StatusBadge tone={RUN_TONE[r.status]}>{RUN_LABEL[r.status]}</StatusBadge>
              </button>
            ),
          },
          { key: 'started', label: 'Started', render: (r) => when(r.startedAt) },
          {
            key: 'actions',
            label: '',
            render: (r) =>
              r.status === 'running' || r.status === 'waiting' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={cancel.isPending}
                  onClick={() => {
                    cancel.mutate({ runId: r.id });
                  }}
                >
                  Cancel
                </Button>
              ) : r.error ? (
                <span className="flex flex-col items-start gap-1.5">
                  <span className="text-xs text-refused">{r.error.message}</span>
                  {r.status === 'failed' ? <TryAgain run={r.id} /> : null}
                </span>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

/** Published versions of this workflow, from the workspace's metadata history. */
function VersionsPanel({ workflow, onRestore }: { workflow: string; onRestore: (props: WorkflowProps) => void }): ReactElement {
  const { settings } = useWorkspace();
  const history = useRead<Version[]>('metadata.history');
  const versions = [...(history.data ?? [])].reverse().flatMap((v) => {
    const op = v.ops.find((o) => o.entry?.id === workflow || o.id === workflow);
    return op ? [{ v, props: op.entry?.props }] : [];
  });
  const when = (at: string): string => formatMoment(at, settings.timeZone);
  return (
    <div className="flex flex-col gap-3">
      {history.error ? <ErrorNote error={history.error} /> : null}
      <LedgerTable
        caption="Versions of this workflow"
        rows={versions}
        rowKey={(x) => String(x.v.version)}
        loading={history.isLoading}
        empty="No versions yet."
        columns={[
          { key: 'version', label: 'Version', render: (x) => `${String(x.v.version)} · ${when(x.v.at)}` },
          { key: 'title', label: 'Change', render: (x) => x.v.title },
          {
            key: 'restore',
            label: '',
            render: (x) =>
              x.props && typeof x.props['name'] === 'string' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onRestore(x.props as unknown as WorkflowProps);
                  }}
                >
                  Restore
                </Button>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

/** A connector trigger the service sends to: its secret address, shown on request (polled triggers need none). */
function ConnectorHook({ workflow }: { workflow: WorkflowInfo }): ReactElement {
  const [path, setPath] = useState<string>();
  const reveal = useWrite<{ workflow: string }, { path: string }>('workflows.connectorHook');
  return (
    <div className="flex flex-col gap-3 rounded-md border border-rule p-3">
      <p className="text-sm text-ink-muted">
        If this trigger is sent by the service, give it this address. Anyone with the address can send to it, so keep it in the
        service&apos;s settings only.
      </p>
      {path !== undefined ? (
        <FormField label="Address">
          {(p) => <Input {...p} readOnly value={`${location.origin}${path}`} className="font-mono text-xs" />}
        </FormField>
      ) : null}
      {reveal.error ? <ErrorNote error={reveal.error} /> : null}
      {path === undefined ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={reveal.isPending}
          onClick={() => {
            reveal.mutate(
              { workflow: workflow.id },
              {
                onSuccess: (r) => {
                  setPath(r.path);
                },
              },
            );
          }}
        >
          Show the address
        </Button>
      ) : null}
    </div>
  );
}

const WEBHOOK_HEADERS = [
  ['x-ew-timestamp', 'The time now, in milliseconds since 1970'],
  ['x-ew-signature', 'sha256= and the HMAC-SHA256, in hex, of the timestamp, a dot and the exact body, made with the secret'],
  ['x-ew-delivery', 'Optional: an id of your own. The same id sent twice runs once'],
] as const;

/** Where other systems send requests, and the secret they sign them with. */
function Webhook({ workflow }: { workflow: WorkflowInfo }): ReactElement {
  const { id } = useWorkspace();
  const [secret, setSecret] = useState<string>();
  const reveal = useWrite<{ workflow: string }, { path: string; secret: string }>('workflows.webhookSecret');
  const rotate = useWrite<{ workflow: string }, { path: string; secret: string }>('workflows.rotateWebhookSecret');
  const path = workflow.props.trigger.type === 'webhook' ? workflow.props.trigger.path : '';
  return (
    <div className="flex flex-col gap-3 rounded-md border border-rule p-3">
      <FormField label="Address" hint="POST the fields here as JSON, with these headers">
        {(p) => <Input {...p} readOnly value={`${location.origin}/v1/hooks/${id}/${path}`} className="font-mono text-xs" />}
      </FormField>
      <dl className="flex flex-col gap-2 text-xs text-ink-muted">
        {WEBHOOK_HEADERS.map(([header, meaning]) => (
          <div key={header}>
            <dt className="font-mono text-ink">{header}</dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
      {secret !== undefined ? (
        <FormField label="Secret" hint="Keep it in the sending system only">
          {(p) => <Input {...p} readOnly value={secret} className="font-mono text-xs" />}
        </FormField>
      ) : null}
      {reveal.error || rotate.error ? <ErrorNote error={reveal.error ?? rotate.error} /> : null}
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={reveal.isPending}
          onClick={() => {
            reveal.mutate(
              { workflow: workflow.id },
              {
                onSuccess: (r) => {
                  setSecret(r.secret);
                },
              },
            );
          }}
        >
          Show the secret
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={rotate.isPending}
          onClick={() => {
            rotate.mutate(
              { workflow: workflow.id },
              {
                onSuccess: (r) => {
                  setSecret(r.secret);
                },
              },
            );
          }}
        >
          Make a new secret
        </Button>
      </div>
    </div>
  );
}
