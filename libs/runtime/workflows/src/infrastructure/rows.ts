import type { ResolvedComponent } from '@ew/platform/layering';
import type { TableRow } from '@ew/platform/tenancy';
import type { Actor, WorkflowProps } from '@ew/shared/contracts';
import { sql } from 'kysely';
import type { RunStatus, RunTrigger, WorkflowRun, WorkflowTask, TaskView } from '../domain/run';
import { fieldsOf } from '../domain/variables';

/** The rows of the workflow tables, and what the rest of the platform sees of them. */
export interface RunRow {
  id: string;
  tenant_id: string;
  workflow: string;
  definition: WorkflowProps;
  trigger: RunTrigger;
  actor: Actor;
  depth: number;
  status: RunStatus;
  wake_at: Date | null;
  attempts: number;
  error: WorkflowRun['error'] | null;
  started_at: Date;
  updated_at: Date;
  finished_at: Date | null;
}

export interface JournalEntry {
  status: 'started' | 'waiting' | 'done' | 'failed';
  output: unknown;
  wake_at: Date | null;
}

export interface TaskRow {
  id: string;
  run_id: string;
  path: string;
  kind: 'approval' | 'form';
  title: string;
  description: unknown;
  roles: string[];
  users: string[];
  fields: WorkflowTask['fields'] | null;
  status: WorkflowTask['status'];
  result: Record<string, unknown> | null;
  created_at: Date;
  due_at: Date | null;
}

// The JSON columns hold what this engine wrote, so their shapes are the engine's own types.
export const asRun = (r: TableRow<'ew.workflow_runs'>): RunRow => r as unknown as RunRow;
export const asTask = (r: TableRow<'ew.workflow_tasks'>): TaskRow => r as unknown as TaskRow;

export const toRun = (r: RunRow): WorkflowRun => ({
  id: r.id,
  workflow: r.workflow,
  status: r.status,
  trigger: r.trigger,
  actor: r.actor,
  depth: r.depth,
  startedAt: new Date(r.started_at).toISOString(),
  ...(r.finished_at ? { finishedAt: new Date(r.finished_at).toISOString() } : {}),
  ...(r.wake_at ? { wakeAt: new Date(r.wake_at).toISOString() } : {}),
  ...(r.error ? { error: r.error } : {}),
});

export const toTask = (r: TaskRow): WorkflowTask => ({
  id: r.id,
  runId: r.run_id,
  kind: r.kind,
  title: r.title,
  ...(r.description !== null && r.description !== undefined ? { description: r.description } : {}),
  roles: r.roles,
  users: r.users,
  ...(r.fields ? { fields: r.fields } : {}),
  status: r.status,
  ...(r.result ? { result: r.result } : {}),
  createdAt: new Date(r.created_at).toISOString(),
  ...(r.due_at ? { dueAt: new Date(r.due_at).toISOString() } : {}),
});

/** The person behind an actor: themselves, or whom an agent acts for. */
export const personOf = (a: Actor): string | undefined => (a.type === 'user' ? a.id : a.type === 'agent' ? a.onBehalfOf : undefined);

/** Runs a person caused, themselves or through their agent (the runs table as `r`). */
export const causedBy = (person: string) =>
  sql<boolean>`((r.actor->>'type' = 'user' AND r.actor->>'id' = ${person}) OR r.actor->>'onBehalfOf' = ${person})`;

/** An actor without the workflow it came through. */
export function stripVia(a: Actor): Actor {
  if (a.type === 'user') return { type: 'user', id: a.id };
  if (a.type === 'agent') return { type: 'agent', id: a.id, onBehalfOf: a.onBehalfOf };
  return a;
}

/** The record a run is about, named by its title field (or its first text field). */
/** The record that started a run, when one did. */
export function subjectOf(trigger: RunTrigger): { object: string; record: string } | undefined {
  const id = (trigger.record ?? trigger.before)?.['id'];
  return trigger.object !== undefined && typeof id === 'string' ? { object: trigger.object, record: id } : undefined;
}

export function aboutOf(trigger: RunTrigger, components: ReadonlyMap<string, ResolvedComponent>): Pick<TaskView, 'about'> {
  const record = trigger.record ?? trigger.before;
  if (trigger.object === undefined || !record || typeof record['id'] !== 'string') return {};
  const object = components.get(`object:${trigger.object}`);
  const titleField =
    (typeof object?.props['titleField'] === 'string' ? object.props['titleField'] : undefined) ??
    fieldsOf(components, trigger.object).find((f) => f.type === 'text')?.key;
  const title = titleField !== undefined ? record[titleField] : undefined;
  const singular = typeof object?.props['labelSingular'] === 'string' ? object.props['labelSingular'] : trigger.object;
  return {
    about: {
      object: trigger.object,
      id: record['id'],
      label: typeof title === 'string' || typeof title === 'number' ? String(title) : singular,
    },
  };
}
