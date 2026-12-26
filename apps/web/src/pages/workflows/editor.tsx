import type { WorkflowProps, WorkflowStep } from '@ew/shared/contracts';
import { Button, FormField, Input, LedgerTable, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, useToast } from '@ew/ui/components';
import { useMemo, useState, type ReactElement } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useApply } from '../../app/apply';
import { ErrorNote, PageHeader } from '../../app/ui';
import { useRead, useWorkspace, useWrite } from '../../app/workspace';
import { keyFromLabel, type ChangeOp } from '../../domain/changes';
import type { WorkflowInfo } from '../../domain/metadata';
import { outputTypes, type Abilities, type AvailableConnector } from '../../domain/connectors';
import { newStep, newStepId, newTrigger, newWorkflow, newWorkflowId, STEP_LABEL, variablesAt, type FormStep } from '../../domain/workflows';
import { WorkflowCanvas, type Selection, type StepOutcome } from './canvas';
import { JsonWorkflow, StepForm, TriggerForm } from './forms';
import { StepPanel, type PanelPick } from './step-panel';

interface Run {
  readonly id: string;
  readonly workflow: string;
  readonly status: 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
  readonly startedAt: string;
  readonly error?: { step?: string; code: string; message: string };
}
interface RunDetail extends Run {
  readonly steps: readonly { path: string; status: string; output: unknown; at: string }[];
}
interface Version {
  readonly version: number;
  readonly at: string;
  readonly title: string;
  readonly ops: readonly { op: string; id?: string; entry?: { id: string; op: string; props?: Record<string, unknown> } }[];
}

const RUN_TONE = { running: 'thread', waiting: 'attention', completed: 'settled', failed: 'refused', cancelled: 'neutral' } as const;
const RUN_LABEL = { running: 'Running', waiting: 'Waiting', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' } as const;

/** Drafts live in this browser until published; storage can be missing or full. */
const draftKey = (workspace: string, id: string): string => `ew.workflowDraft.${workspace}.${id}`;
function loadDraft(key: string): WorkflowProps | undefined {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as WorkflowProps) : undefined;
  } catch {
    return undefined;
  }
}
function saveDraft(key: string, w: WorkflowProps | undefined): void {
  try {
    if (w === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(w));
  } catch {
    // Without storage the draft lasts until the page closes.
  }
}

/**
 * A workflow on a canvas: the trigger and steps top to bottom, the selected one's settings beside
 * them, with its runs and versions. Changes stay a draft (kept in this browser) until published;
 * publishing is a checked metadata change like any other, so it can be rolled back.
 */
export function WorkflowEditor(): ReactElement {
  const { workflowId = 'new' } = useParams();
  const { meta } = useWorkspace();
  // A new published version starts the editor afresh (a draft kept in this browser stays).
  return <Editor key={`${workflowId}:${String(meta.version)}`} workflowId={workflowId} />;
}

function Editor({ workflowId }: { workflowId: string }): ReactElement {
  const { id: workspace, meta, can } = useWorkspace();
  const existing = workflowId === 'new' ? undefined : (meta.component(workflowId) as WorkflowInfo | undefined);
  const published = useMemo(() => existing?.props ?? newWorkflow(meta), [existing, meta]);
  const key = draftKey(workspace, workflowId);
  const [draft, setDraftState] = useState<WorkflowProps>(() => loadDraft(key) ?? published);
  const [selected, setSelected] = useState<Selection | undefined>({ kind: 'trigger' });
  const [json, setJson] = useState(false);
  const [tab, setTab] = useState('settings');
  const [runId, setRunId] = useState<string>();
  // The step panel: where a picked step goes, or the trigger (ADR 0040).
  const [panel, setPanel] = useState<{ mode: 'step'; index: number } | { mode: 'trigger' } | undefined>(undefined);
  const catalog = useRead<AvailableConnector[]>('connectors.catalog');
  const abilities = useRead<Abilities[]>('connections.actions', {}, { enabled: can('useConnections') });
  const navigate = useNavigate();
  const toast = useToast();
  const { run, error, busy, confirm } = useApply();
  const start = useWrite<{ workflow: string }, { runId: string }>('workflows.start');
  const editable = can('manageMetadata');

  const dirty = JSON.stringify(draft) !== JSON.stringify(published) || existing === undefined;
  const setDraft = (w: WorkflowProps): void => {
    setDraftState(w);
    saveDraft(key, w);
  };

  const detail = useRead<RunDetail>('workflows.run', { runId }, { enabled: runId !== undefined });
  const outcomes = useMemo(() => {
    const m = new Map<string, StepOutcome>();
    for (const s of detail.data?.steps ?? []) {
      const top = s.path.split('.')[0] ?? s.path;
      m.set(top, s.status === 'done' ? 'done' : 'waiting');
    }
    const failed = detail.data?.error?.step?.split('.')[0];
    if (failed !== undefined) m.set(failed, 'failed');
    return m;
  }, [detail.data]);

  if (workflowId !== 'new' && !existing) return <ErrorNote error={new Error(`There is no workflow ${workflowId}`)} />;

  const publish = (): void => {
    const id = existing?.id ?? newWorkflowId(meta, keyFromLabel(draft.name));
    const op: ChangeOp =
      existing && existing.definedBy !== 'tenant'
        ? { op: 'upsertEntry', entry: { op: 'patch', id, props: draft as unknown as Record<string, unknown> } }
        : { op: 'upsertEntry', entry: { op: 'define', id, type: 'workflow', props: draft as unknown as Record<string, unknown> } };
    run(`${existing ? 'Change' : 'Add'} workflow ${draft.name}`, [op], () => {
      saveDraft(key, undefined);
      if (!existing) void navigate(`/w/${workspace}/builder/workflow/${id}`, { replace: true });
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
      saveDraft(key, undefined);
      void navigate(`/w/${workspace}/builder/~/workflows`);
    });
  };
  const addStep = (index: number, type: FormStep | 'branch'): void => {
    const step: WorkflowStep =
      type === 'branch'
        ? { id: newStepId(draft.steps, 'branch'), type: 'branch', branches: [{ when: 'TRUE', label: 'Path 1', steps: [] }] }
        : newStep(meta, draft.steps, type);
    setDraft({ ...draft, steps: [...draft.steps.slice(0, index), step, ...draft.steps.slice(index)] });
    setSelected({ kind: 'step', index });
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
    const index = panel?.mode === 'step' ? panel.index : draft.steps.length;
    if (p.kind === 'builtin') {
      addStep(index, p.type);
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
    setDraft({ ...draft, steps: [...draft.steps.slice(0, index), step, ...draft.steps.slice(index)] });
    setSelected({ kind: 'step', index });
    setTab('settings');
  };
  const status = existing === undefined ? 'New' : existing.props.enabled === false ? 'Off' : 'Active';
  const step = selected?.kind === 'step' ? draft.steps[selected.index] : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <Input
              aria-label="Workflow name"
              className="h-8 w-72 text-md font-semibold"
              value={draft.name}
              disabled={!editable}
              onChange={(e) => {
                setDraft({ ...draft, name: e.target.value });
              }}
            />
            <StatusBadge tone={status === 'Active' ? 'settled' : status === 'Off' ? 'neutral' : 'thread'}>{status}</StatusBadge>
            {dirty && existing ? <StatusBadge tone="attention">Draft</StatusBadge> : null}
          </span>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setJson(!json);
              }}
            >
              {json ? 'Back to the canvas' : 'Edit as JSON'}
            </Button>
            {existing && existing.props.trigger.type === 'manual' && existing.props.trigger.object === undefined ? (
              <Button
                variant="outline"
                disabled={start.isPending || dirty}
                onClick={() => {
                  start.mutate(
                    { workflow: existing.id },
                    {
                      onSuccess: (r) => {
                        toast({ tone: 'settled', message: 'Test run started' });
                        setRunId(r.runId);
                        setTab('runs');
                      },
                    },
                  );
                }}
              >
                Test run
              </Button>
            ) : null}
            {existing && editable ? (
              <Button variant="outline" disabled={busy} onClick={toggle}>
                {existing.props.enabled === false ? 'Turn on' : 'Turn off'}
              </Button>
            ) : null}
            {dirty && existing ? (
              <Button
                variant="ghost"
                onClick={() => {
                  saveDraft(key, undefined);
                  setDraftState(published);
                }}
              >
                Discard draft
              </Button>
            ) : null}
            {editable ? (
              <Button disabled={!dirty || busy} onClick={publish}>
                Publish
              </Button>
            ) : null}
          </div>
        }
      />
      {error || start.error ? (
        <div className="px-6 pt-3">
          <ErrorNote error={error ?? start.error} />
        </div>
      ) : null}
      {confirm}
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
      {json ? (
        <div className="max-w-4xl px-6 py-6">
          <JsonWorkflow workflow={draft} onChange={setDraft} />
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_26rem] border-t border-rule">
          <div className="min-h-0 overflow-auto">
            <WorkflowCanvas
              workflow={draft}
              selected={selected}
              readOnly={!editable}
              outcomes={runId !== undefined ? outcomes : undefined}
              onSelect={(s) => {
                setSelected(s);
                setTab('settings');
              }}
              apps={catalog.data ?? []}
              onAdd={(index) => {
                setPanel({ mode: 'step', index });
              }}
            />
          </div>
          <aside className="min-h-0 overflow-auto border-l border-rule bg-background">
            <Tabs value={tab} onValueChange={setTab} className="px-4 pt-3">
              <TabsList variant="line" aria-label="Workflow panel">
                <TabsTrigger value="settings">Settings</TabsTrigger>
                <TabsTrigger value="runs" disabled={!existing}>
                  Runs
                </TabsTrigger>
                <TabsTrigger value="versions" disabled={!existing}>
                  Versions
                </TabsTrigger>
              </TabsList>
              <TabsContent value="settings" className="py-4">
                {selected?.kind === 'trigger' ? (
                  <div className="flex flex-col gap-6">
                    <TriggerForm
                      trigger={draft.trigger}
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
                    {existing?.definedBy === 'tenant' && editable ? (
                      <Button variant="ghost" className="self-start text-refused" onClick={remove}>
                        Remove this workflow
                      </Button>
                    ) : null}
                  </div>
                ) : step && selected?.kind === 'step' ? (
                  <div className="flex flex-col gap-4" key={step.id}>
                    <p className="text-sm font-medium">{STEP_LABEL[step.type]}</p>
                    <StepForm
                      step={step}
                      variables={variablesAt(meta, draft, selected.index)}
                      onChange={(s) => {
                        setDraft({ ...draft, steps: draft.steps.map((x, i) => (i === selected.index ? s : x)) });
                      }}
                    />
                    <Button
                      variant="ghost"
                      className="self-start text-refused"
                      disabled={!editable}
                      onClick={() => {
                        setDraft({ ...draft, steps: draft.steps.filter((_, i) => i !== selected.index) });
                        setSelected({ kind: 'trigger' });
                      }}
                    >
                      Remove this step
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-ink-muted">Select the trigger or a step to change it.</p>
                )}
              </TabsContent>
              <TabsContent value="runs" className="py-4">
                {existing ? <RunsPanel workflow={existing.id} selected={runId} onSelect={setRunId} /> : null}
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
      )}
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
  const runs = useRead<Run[]>('workflows.runs', { workflow, limit: 50 });
  const cancel = useWrite<{ runId: string }>('workflows.cancel');
  const when = (at: string): string =>
    new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: settings.timeZone }).format(new Date(at));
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
                <span className="text-xs text-refused">{r.error.message}</span>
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
  const when = (at: string): string =>
    new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: settings.timeZone }).format(new Date(at));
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

/** Where other systems send requests, and the secret they sign them with. */
function Webhook({ workflow }: { workflow: WorkflowInfo }): ReactElement {
  const { id } = useWorkspace();
  const [secret, setSecret] = useState<string>();
  const reveal = useWrite<{ workflow: string }, { path: string; secret: string }>('workflows.webhookSecret');
  const rotate = useWrite<{ workflow: string }, { path: string; secret: string }>('workflows.rotateWebhookSecret');
  const path = workflow.props.trigger.type === 'webhook' ? workflow.props.trigger.path : '';
  return (
    <div className="flex flex-col gap-3 rounded-md border border-rule p-3">
      <FormField label="Address" hint="POST JSON here, signed with the secret (HMAC-SHA256 of the exact body)">
        {(p) => <Input {...p} readOnly value={`${location.origin}/v1/hooks/${id}/${path}`} className="font-mono text-xs" />}
      </FormField>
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
