import type { Engine } from '@ew/kernel';
import type { CommandAccess, CommandContext } from '@ew/platform/commands';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { TenantDatabase } from '@ew/platform/tenancy';
import type { Actor, AiQuestion, ModuleEventContract } from '@ew/shared/contracts';
import type { Clock } from '@ew/shared/utils';
import type { TaskView } from '../domain/run';

/** What the workflow engine needs from the platform around it. */
export interface WorkflowEngineDeps {
  readonly db: TenantDatabase;
  /** Runs commands as the run's actor (the command bus). */
  readonly execute: (ctx: CommandContext, command: string, input: unknown) => Promise<unknown>;
  readonly access: (tenantId: string, actor: Actor) => CommandAccess;
  /** The workspace's resolved metadata. */
  readonly components: (tenantId: string) => Promise<ReadonlyMap<string, ResolvedComponent>>;
  readonly engine: Engine;
  readonly clock?: Clock;
  /** Runs code steps (sandboxed JavaScript). Without it code steps fail. */
  readonly code?: { run(source: string, input: unknown, limits: { timeoutMs: number }): Promise<unknown> };
  /** Every module event the platform knows (from the registry). Without it module events start nothing. */
  readonly moduleEvents?: readonly ModuleEventContract[];
  /** Runs extension steps of installed modules. Without it extension steps fail. */
  readonly extension?: (ctx: CommandContext, ref: string, input: unknown) => Promise<unknown>;
  /** Calls a web API connection of the workspace. Without it httpRequest steps fail. */
  readonly http?: (
    tenantId: string,
    connection: string,
    call: {
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      path: string;
      query?: Record<string, string>;
      headers?: Record<string, string>;
      body?: unknown;
      idempotencyKey?: string;
    },
  ) => Promise<{ status: number; ok: boolean; body: unknown }>;
  /**
   * Told when an approval or form is assigned (once, when the task is created) and when someone
   * answers it, after the answer is saved. Failures are the listener's; they never fail a run.
   */
  readonly taskEvents?: {
    assigned(tenantId: string, task: TaskView): Promise<void>;
    decided(tenantId: string, task: TaskView): Promise<void>;
  };
  /** Told once when a run stops with an error it cannot get past. */
  readonly runFailed?: (
    tenantId: string,
    run: { readonly id: string; readonly workflow: string; readonly name: string; readonly error: string },
  ) => Promise<void>;
  /** The members with one of the roles, by user id. Without it nothing is shared out among people. */
  readonly peopleWith?: (tenantId: string, roles: readonly string[]) => Promise<readonly string[]>;
  /** Shows people a notification in the app (and by email, as each wants). Without it notify steps fail. */
  readonly notify?: (
    tenantId: string,
    n: {
      readonly people: readonly string[];
      readonly roles: readonly string[];
      readonly title: string;
      readonly text: string;
      readonly opens?: { readonly object: string; readonly record: string };
      /** The same step of the same run tells each person once. */
      readonly key: string;
    },
  ) => Promise<number>;
  /**
   * Runs an action of a connector connection (ADR 0038), retried with the same idempotency key.
   * Without it connectorAction steps fail.
   */
  readonly connector?: (
    tenantId: string,
    connection: string,
    action: string,
    input: Record<string, unknown>,
    idempotencyKey: string,
    /** The connector and version the step was made with (ADR 0040); without it the newest. */
    pin?: { connector?: string; version?: string },
  ) => Promise<{ ok: boolean; status: number; data: unknown; error?: string }>;
  /** Writes text with the workspace's model, as the run's actor. Without it aiAgent steps fail. */
  readonly write?: (tenantId: string, actor: Actor, request: { instructions: string; input: unknown; maxWords: number }) => Promise<string>;
  /** Answers questions about data with the same model: numbers as exact text, a choice by its id, null where the data does not say. */
  readonly answer?: (
    tenantId: string,
    actor: Actor,
    request: { instructions: string; input: unknown; questions: readonly AiQuestion[] },
  ) => Promise<Record<string, unknown>>;
  /** Sends email through an SMTP connection. Without it sendEmail steps fail. */
  readonly email?: (
    tenantId: string,
    connection: string,
    msg: {
      to: string[];
      cc?: string[];
      subject: string;
      text: string;
      html?: string;
      messageId?: string;
      attachments?: { name: string; bytes: Uint8Array }[];
    },
  ) => Promise<{ messageId: string }>;
  /** Makes a document of a record with the actor's rights (ADR 0047). Without it documents cannot be attached. */
  readonly document?: (tenantId: string, actor: Actor, document: string, recordId: string) => Promise<{ name: string; bytes: Uint8Array }>;
}
