import type { Actor, EventFieldType } from '@ew/shared/contracts';

/** A run of a workflow, its steps and the tasks people answer, as the rest of the platform sees them. */

export type RunStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';

export interface RunTrigger {
  readonly type: 'recordEvent' | 'manual' | 'schedule' | 'webhook' | 'moduleEvent' | 'connector';
  /** moduleEvent: the declared payload fields and their types. */
  readonly eventFields?: Readonly<Record<string, EventFieldType>>;
  /** schedule: the time the run was due. */
  readonly scheduledAt?: string;
  /** webhook and connector: the declared fields of the request body or item. */
  readonly payload?: Record<string, unknown>;
  readonly event?: string;
  readonly object?: string;
  /** The record as it was when the run started (values plus id). */
  readonly record?: Record<string, unknown> | null;
  readonly before?: Record<string, unknown> | null;
  /** manual, for many at once: the records that were chosen. */
  readonly records?: readonly Record<string, unknown>[];
}

export interface WorkflowRun {
  readonly id: string;
  readonly workflow: string;
  readonly status: RunStatus;
  readonly trigger: RunTrigger;
  readonly actor: Actor;
  readonly depth: number;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly wakeAt?: string;
  readonly error?: { readonly step?: string; readonly code: string; readonly message: string };
}

/** A run with the name of its workflow, unless that is gone, and the record that started it, for lists of runs. */
export interface RunView extends WorkflowRun {
  readonly name?: string;
  readonly about?: { readonly object: string; readonly id: string; readonly label: string };
}

/** How one workflow is doing: its last run, and what ran since a moment. */
export interface WorkflowActivity {
  readonly workflow: string;
  readonly last?: { readonly id: string; readonly status: RunStatus; readonly startedAt: string; readonly message?: string };
  readonly runs: number;
  readonly failed: number;
}

/** One journal entry of a run, as the run inspector shows it (ADR 0041). */
export interface RunStep {
  /** The step's id; inside a branch `branch/1/step`, inside a loop `loop[2]/step`. */
  readonly path: string;
  readonly status: 'started' | 'waiting' | 'done' | 'failed';
  readonly output: unknown;
  /** What the step was given, its formulas worked out (runs before ADR 0041 have none). */
  readonly input?: unknown;
  readonly error?: { readonly code: string; readonly message: string; readonly details?: unknown };
  readonly startedAt?: string;
  readonly at: string;
}

export interface WorkflowTask {
  readonly id: string;
  readonly runId: string;
  readonly kind: 'approval' | 'form';
  readonly title: string;
  readonly description?: unknown;
  readonly roles: readonly string[];
  readonly users: readonly string[];
  readonly fields?: readonly { key: string; label: string; type: string; required?: boolean }[];
  readonly status: 'open' | 'done' | 'expired' | 'cancelled';
  readonly result?: Record<string, unknown>;
  readonly createdAt: string;
  readonly dueAt?: string;
}

/** A task with what it is about, for Approvals and notifications. */
export interface TaskView extends WorkflowTask {
  readonly workflow: { readonly id: string; readonly name: string };
  /** The record that started the run, when there is one. */
  readonly about?: { readonly object: string; readonly id: string; readonly label: string };
  /** The person whose run asked (the run's actor). */
  readonly askedBy?: Actor;
  readonly decidedBy?: Actor;
  readonly decidedAt?: string;
  /** The viewer may answer it now. */
  readonly canAnswer: boolean;
}

/** Which tasks Approvals lists (spec workspace-start section 3). */
export type TaskFilter = 'open' | 'waiting' | 'forms' | 'asked' | 'decided';
