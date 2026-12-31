import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Cron } from 'croner';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { SecretBox } from '@ew/platform/secrets';
import { sql } from 'kysely';
import { jsonb, type TenantDatabase } from '@ew/platform/tenancy';
import { workflowPropsSchema, type Actor, type WorkflowProps } from '@ew/shared/contracts';
import { DomainError, stableStringify, systemClock, type Clock, eachApart } from '@ew/shared/utils';
import type { WorkflowEngine } from './workflow-engine';
import type { RunTrigger } from '../domain/run';

/** Signed webhook requests older or newer than this are refused (replay protection). */
export const WEBHOOK_TOLERANCE_MS = 5 * 60_000;
export const WEBHOOK_MAX_BYTES = 256 * 1024;

/** Connector triggers' requests and webhook checks (ADR 0038), from the connections library. */
export interface ConnectorTriggerPort {
  /** Minutes between polls, or undefined when the service sends its items (webhook). */
  pollInterval(tenantId: string, connection: string, trigger: string, pin?: TriggerPin): Promise<number | undefined>;
  poll(
    tenantId: string,
    connection: string,
    trigger: string,
    settings: unknown,
    state: { lastPolledAt?: string },
    pin?: TriggerPin,
  ): Promise<readonly { id?: string; payload: Record<string, unknown> }[]>;
  webhook(
    tenantId: string,
    connection: string,
    trigger: string,
    req: { headers: Readonly<Record<string, string>>; body: string },
    pin?: TriggerPin,
  ): Promise<{ respond: unknown } | { items: readonly { id?: string; payload: Record<string, unknown> }[] }>;
}

/** The connector and version a connector trigger was saved with (ADR 0040). */
export interface TriggerPin {
  connector?: string;
  version?: string;
}

/** The version a connector trigger was saved with: polls and deliveries read that definition. */
function pinOf(t: { connector?: string | undefined; version?: string | undefined }): TriggerPin {
  return { ...(t.connector !== undefined ? { connector: t.connector } : {}), ...(t.version !== undefined ? { version: t.version } : {}) };
}

/** Items kept per poll trigger to recognise ones already seen. */
const SEEN = 1000;
/** Runs one poll may start; more wait for the next poll. */
const MAX_RUNS_PER_POLL = 50;
/** How long a claimed poll stays with one worker before another may take it. */
const POLL_LEASE_MS = 120_000;
/** When a schedule is tried again after its workspace's setup did not load. */
const UNREADABLE_WAIT_MS = 300_000;

export interface TriggerDeps {
  readonly db: TenantDatabase;
  readonly engine: WorkflowEngine;
  readonly components: (tenantId: string) => Promise<ReadonlyMap<string, ResolvedComponent>>;
  readonly timeZone: (tenantId: string) => Promise<string>;
  /** Seals webhook secrets at rest. Without it webhook triggers are refused. */
  readonly secrets?: SecretBox;
  readonly clock?: Clock;
  /** Connector triggers; without it they never fire. */
  readonly connectors?: ConnectorTriggerPort;
}

const hash = (w: WorkflowProps): string => createHash('sha256').update(stableStringify(w)).digest('hex');
const secretContext = (tenantId: string, workflow: string): string => `tenant/${tenantId}/webhook/${workflow}`;
const tokenContext = (tenantId: string, workflow: string): string => `tenant/${tenantId}/connector-hook/${workflow}`;
const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');
const sourceOf = (t: { connection: string; trigger: string; input?: unknown }): string =>
  stableStringify({ connection: t.connection, trigger: t.trigger, input: t.input ?? {} });

interface ConnectorState {
  readonly seen?: readonly string[];
  readonly lastPolledAt?: string;
  /** Which connection, trigger and settings the state belongs to. */
  readonly source?: string;
}

function enabledWorkflows(components: ReadonlyMap<string, ResolvedComponent>): { id: string; def: WorkflowProps }[] {
  const out: { id: string; def: WorkflowProps }[] = [];
  for (const c of components.values()) {
    if (c.type !== 'workflow') continue;
    const p = workflowPropsSchema.safeParse(c.props);
    if (p.success && p.data.enabled !== false) out.push({ id: c.id, def: p.data });
  }
  return out;
}

/**
 * Schedule and webhook triggers. They follow the workspace metadata: `sync` after every change
 * (and again from the worker, so a missed sync heals). A scheduled or webhook run acts as the
 * person who last saved the workflow; if they may no longer do what it does, the run fails.
 */
export class WorkflowTriggers {
  private readonly clock: Clock;

  constructor(private readonly deps: TriggerDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  /** Bring schedules and webhooks in line with metadata `version`, saved by `actor`. */
  async sync(tenantId: string, version: number, actor: Actor): Promise<void> {
    const workflows = enabledWorkflows(await this.deps.components(tenantId));
    const zone = await this.deps.timeZone(tenantId);
    const now = this.clock.now();
    await this.deps.db.tx(tenantId, async (q) => {
      const schedules = new Map((await q.selectFrom('ew.workflow_schedules').selectAll().execute()).map((r) => [r.workflow, r]));
      const hooks = new Map(
        (await q.selectFrom('ew.workflow_webhooks').select(['workflow', 'definition_hash', 'run_as']).execute()).map((r) => [
          r.workflow,
          r,
        ]),
      );
      const connectorRows = new Map(
        (await q.selectFrom('ew.workflow_connector_triggers').select(['workflow', 'definition_hash', 'run_as', 'state']).execute()).map(
          (r) => [r.workflow, r],
        ),
      );
      const keepS = new Set<string>();
      const keepH = new Set<string>();
      const keepC = new Set<string>();
      for (const { id, def } of workflows) {
        const t = def.trigger;
        const h = hash(def);
        if (t.type === 'schedule') {
          keepS.add(id);
          const tz = t.timeZone ?? zone;
          const old = schedules.get(id);
          const runAs = old && old.definition_hash === h ? old.run_as : actor;
          const timingSame = old?.cron === t.cron && old.time_zone === tz;
          const next = timingSame ? new Date(old.next_at) : nextFire(t.cron, tz, now);
          if (!next) continue;
          const schedule = {
            cron: t.cron,
            time_zone: tz,
            definition_hash: h,
            run_as: jsonb(runAs),
            next_at: next,
            metadata_version: version,
          };
          await q
            .insertInto('ew.workflow_schedules')
            .values({ tenant_id: tenantId, workflow: id, ...schedule })
            .onConflict((oc) => oc.columns(['tenant_id', 'workflow']).doUpdateSet(schedule))
            .execute();
        } else if (t.type === 'connector') {
          keepC.add(id);
          const old = connectorRows.get(id);
          const source = sourceOf(t);
          if (old) {
            const same = (old.state as ConnectorState).source === source;
            await q
              .updateTable('ew.workflow_connector_triggers')
              .set({
                connection: t.connection,
                trigger: t.trigger,
                settings: jsonb(t.input ?? {}),
                definition_hash: h,
                run_as: jsonb(old.definition_hash === h ? old.run_as : actor),
                metadata_version: version,
                // Another connection, trigger or settings: start over, remembering what is there first.
                ...(same ? {} : { state: jsonb({ source }), primed: false, failures: 0, last_error: null, next_poll_at: now }),
              })
              .where('workflow', '=', id)
              .execute();
          } else if (this.deps.secrets) {
            const token = `ct_${randomBytes(24).toString('base64url')}`;
            await q
              .insertInto('ew.workflow_connector_triggers')
              .values({
                tenant_id: tenantId,
                workflow: id,
                connection: t.connection,
                trigger: t.trigger,
                settings: jsonb(t.input ?? {}),
                definition_hash: h,
                run_as: jsonb(actor),
                token: this.deps.secrets.seal(token, tokenContext(tenantId, id)),
                token_hash: tokenHash(token),
                next_poll_at: now,
                state: jsonb({ source }),
                metadata_version: version,
              })
              .execute();
          }
        } else if (t.type === 'webhook') {
          keepH.add(id);
          const old = hooks.get(id);
          if (old) {
            await q
              .updateTable('ew.workflow_webhooks')
              .set({
                path: t.path,
                definition_hash: h,
                run_as: jsonb(old.definition_hash === h ? old.run_as : actor),
                metadata_version: version,
              })
              .where('workflow', '=', id)
              .execute();
          } else if (this.deps.secrets) {
            await q
              .insertInto('ew.workflow_webhooks')
              .values({
                tenant_id: tenantId,
                workflow: id,
                path: t.path,
                secret: this.deps.secrets.seal(newSecret(), secretContext(tenantId, id)),
                definition_hash: h,
                run_as: jsonb(actor),
                metadata_version: version,
                rotated_at: now,
              })
              .execute();
          }
        }
      }
      const goneS = [...schedules.keys()].filter((w) => !keepS.has(w));
      const goneH = [...hooks.keys()].filter((w) => !keepH.has(w));
      if (goneS.length > 0) await q.deleteFrom('ew.workflow_schedules').where('workflow', 'in', goneS).execute();
      if (goneH.length > 0) await q.deleteFrom('ew.workflow_webhooks').where('workflow', 'in', goneH).execute();
      const goneC = [...connectorRows.keys()].filter((w) => !keepC.has(w));
      if (goneC.length > 0) await q.deleteFrom('ew.workflow_connector_triggers').where('workflow', 'in', goneC).execute();
      // A slower sync of an older version never moves the mark back.
      await q
        .insertInto('ew.workflow_trigger_sync')
        .values({ tenant_id: tenantId, metadata_version: version, synced_at: now })
        .onConflict((oc) =>
          oc.column('tenant_id').doUpdateSet({
            metadata_version: sql<number>`GREATEST(ew.workflow_trigger_sync.metadata_version, EXCLUDED.metadata_version)`,
            synced_at: now,
          }),
        )
        .execute();
    });
  }

  /** Workspaces whose triggers lag their metadata (a sync was missed): sync them. */
  async heal(limit = 50): Promise<number> {
    const stale = await this.deps.db.systemDb
      .selectFrom('ew.workspace_metadata as m')
      .innerJoin('ew.metadata_versions as v', (j) => j.onRef('v.tenant_id', '=', 'm.tenant_id').onRef('v.version', '=', 'm.version'))
      .leftJoin('ew.workflow_trigger_sync as s', 's.tenant_id', 'm.tenant_id')
      .select(['m.tenant_id', 'm.version', 'v.actor'])
      .where((eb) => eb.or([eb('s.metadata_version', 'is', null), eb('s.metadata_version', '<', eb.ref('m.version'))]))
      .orderBy('m.tenant_id')
      .limit(limit)
      .execute();
    await eachApart(stale, (s) => this.sync(s.tenant_id, s.version, s.actor as unknown as Actor));
    return stale.length;
  }

  /** Start runs for schedules that are due; each schedule fires once and moves to its next time. */
  async fire(limit = 50): Promise<number> {
    let fired = 0;
    let broken: { readonly error: unknown } | undefined;
    await this.deps.db.systemTx(async (q) => {
      const now = this.clock.now();
      const due = await q
        .selectFrom('ew.workflow_schedules')
        .selectAll()
        .where('next_at', '<=', now)
        .orderBy('next_at')
        .limit(limit)
        .forUpdate()
        .skipLocked()
        .execute();
      for (const s of due) {
        const schedule = q.updateTable('ew.workflow_schedules').where('tenant_id', '=', s.tenant_id).where('workflow', '=', s.workflow);
        let def: WorkflowProps | undefined;
        try {
          def = enabledWorkflows(await this.deps.components(s.tenant_id)).find((w) => w.id === s.workflow)?.def;
        } catch (error) {
          // A workspace whose setup does not load lets the others go first, and is tried again soon.
          broken ??= { error };
          await schedule.set({ next_at: new Date(now.getTime() + UNREADABLE_WAIT_MS) }).execute();
          continue;
        }
        // Missed times (downtime) fire once, not once per missed slot.
        const next = nextFire(s.cron, s.time_zone, now);
        if (def) {
          const trigger: RunTrigger = { type: 'schedule', scheduledAt: new Date(s.next_at).toISOString() };
          const actor = s.run_as as unknown as Actor;
          await this.deps.engine.start(s.tenant_id, { workflow: s.workflow, definition: def, trigger, actor, depth: 1 }, q);
          fired++;
        }
        if (next) await schedule.set({ next_at: next, last_at: now }).execute();
        else await q.deleteFrom('ew.workflow_schedules').where('tenant_id', '=', s.tenant_id).where('workflow', '=', s.workflow).execute();
      }
    });
    if (broken) throw broken.error;
    return fired;
  }

  /** The signing secret and where to send requests, for whoever sets up the sender. */
  async webhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }> {
    const box = this.box();
    const r = await this.deps.db.tx(tenantId, (q) =>
      q.selectFrom('ew.workflow_webhooks').select(['path', 'secret', 'rotated_at']).where('workflow', '=', workflow).executeTakeFirst(),
    );
    if (!r) throw new DomainError('NOT_FOUND', `${workflow} has no webhook`);
    return { path: r.path, secret: box.open(r.secret, secretContext(tenantId, workflow)), rotatedAt: new Date(r.rotated_at).toISOString() };
  }

  async rotateWebhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }> {
    const box = this.box();
    const n = await this.deps.db.tx(tenantId, (q) =>
      q
        .updateTable('ew.workflow_webhooks')
        .set({ secret: box.seal(newSecret(), secretContext(tenantId, workflow)), rotated_at: this.clock.now() })
        .where('workflow', '=', workflow)
        .executeTakeFirst(),
    );
    if (n.numUpdatedRows === 0n) throw new DomainError('NOT_FOUND', `${workflow} has no webhook`);
    return this.webhookSecret(tenantId, workflow);
  }

  /**
   * A webhook request. It must carry `x-ew-timestamp` (ms since epoch) and `x-ew-signature`
   * ("sha256=" + hex HMAC-SHA256 of `${timestamp}.${body}` with the workflow's secret), and may carry
   * `x-ew-delivery` (an id: a repeated delivery starts nothing new). Starts one run.
   */
  async receive(
    tenantId: string,
    path: string,
    headers: { timestamp?: string; signature?: string; delivery?: string },
    body: string,
  ): Promise<{ runId: string; duplicate: boolean }> {
    const box = this.box();
    const denied = new DomainError('UNAUTHENTICATED', 'The webhook signature is not valid');
    if (Buffer.byteLength(body) > WEBHOOK_MAX_BYTES)
      throw new DomainError('VALIDATION_FAILED', `The body may be at most ${WEBHOOK_MAX_BYTES} bytes`);
    const hook = await this.deps.db.tx(tenantId, (q) =>
      q.selectFrom('ew.workflow_webhooks').select(['workflow', 'secret', 'run_as']).where('path', '=', path).executeTakeFirst(),
    );
    if (!hook) throw new DomainError('NOT_FOUND', 'No such webhook');
    const ts = Number(headers.timestamp);
    if (!Number.isFinite(ts) || Math.abs(this.clock.now().getTime() - ts) > WEBHOOK_TOLERANCE_MS) throw denied;
    const expected = Buffer.from(
      `sha256=${createHmac('sha256', box.open(hook.secret, secretContext(tenantId, hook.workflow)))
        .update(`${headers.timestamp}.${body}`)
        .digest('hex')}`,
    );
    const given = Buffer.from(headers.signature ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw denied;
    let json: unknown;
    try {
      json = body.length > 0 ? JSON.parse(body) : {};
    } catch {
      throw new DomainError('VALIDATION_FAILED', 'The body must be JSON');
    }
    const def = enabledWorkflows(await this.deps.components(tenantId)).find((w) => w.id === hook.workflow)?.def;
    if (def?.trigger.type !== 'webhook') throw new DomainError('NOT_FOUND', 'No such webhook');
    const payload = pick(json, def.trigger.fields);
    const delivery = headers.delivery?.slice(0, 200);
    return this.deps.db.tx(tenantId, async (q) => {
      if (delivery) {
        const seen = await q
          .selectFrom('ew.workflow_deliveries')
          .select('run_id')
          .where('workflow', '=', hook.workflow)
          .where('delivery', '=', delivery)
          .executeTakeFirst();
        if (seen) return { runId: seen.run_id, duplicate: true };
      }
      const runId = await this.deps.engine.start(
        tenantId,
        {
          workflow: hook.workflow,
          definition: def,
          trigger: { type: 'webhook', payload },
          actor: hook.run_as as unknown as Actor,
          depth: 1,
        },
        q,
      );
      if (delivery)
        await q
          .insertInto('ew.workflow_deliveries')
          .values({ tenant_id: tenantId, workflow: hook.workflow, delivery, run_id: runId, received_at: this.clock.now() })
          .execute();
      return { runId, duplicate: false };
    });
  }

  /** Where a connector trigger's service sends items: a secret address for this workflow. */
  async connectorHook(tenantId: string, workflow: string): Promise<{ path: string }> {
    const box = this.box();
    const r = await this.deps.db.tx(tenantId, (q) =>
      q.selectFrom('ew.workflow_connector_triggers').select('token').where('workflow', '=', workflow).executeTakeFirst(),
    );
    if (!r) throw new DomainError('NOT_FOUND', `${workflow} has no connector trigger`);
    return { path: `/v1/hooks/connectors/${tenantId}/${box.open(r.token, tokenContext(tenantId, workflow))}` };
  }

  /**
   * Poll the connector triggers that are due. The first poll of a trigger only remembers what is
   * there; later polls start one run per new item (by id), at most 50 per poll. Failures back off.
   */
  async pollConnectors(limit = 20): Promise<number> {
    const port = this.deps.connectors;
    if (!port) return 0;
    const now = this.clock.now();
    // Claim the due rows briefly, so the requests run outside any transaction.
    const due = await this.deps.db.systemTx(async (q) => {
      const rows = await q
        .selectFrom('ew.workflow_connector_triggers')
        .selectAll()
        .where('next_poll_at', '<=', now)
        .orderBy('next_poll_at')
        .limit(limit)
        .forUpdate()
        .skipLocked()
        .execute();
      for (const r of rows)
        await q
          .updateTable('ew.workflow_connector_triggers')
          .set({ next_poll_at: new Date(now.getTime() + POLL_LEASE_MS) })
          .where('tenant_id', '=', r.tenant_id)
          .where('workflow', '=', r.workflow)
          .execute();
      return rows;
    });
    let started = 0;
    await eachApart(due, async (r) => {
      const at = (minutes: number | null): Date | null => (minutes === null ? null : new Date(now.getTime() + minutes * 60_000));
      const save = (values: Record<string, unknown>): Promise<unknown> =>
        this.deps.db.tx(r.tenant_id, (q) =>
          q.updateTable('ew.workflow_connector_triggers').set(values).where('workflow', '=', r.workflow).execute(),
        );
      const def = enabledWorkflows(await this.deps.components(r.tenant_id)).find((w) => w.id === r.workflow)?.def;
      if (def?.trigger.type !== 'connector') return;
      const trigger = def.trigger;
      const pin = pinOf(trigger);
      let interval: number | undefined;
      try {
        interval = await port.pollInterval(r.tenant_id, r.connection, r.trigger, pin);
      } catch (e) {
        await save({ failures: r.failures + 1, last_error: messageOf(e), next_poll_at: at(backoff(5, r.failures + 1)) });
        return;
      }
      // The service sends this trigger's items; nothing to poll.
      if (interval === undefined) {
        await save({ next_poll_at: null, last_error: null, failures: 0 });
        return;
      }
      const state = r.state as ConnectorState;
      try {
        const items = await port.poll(
          r.tenant_id,
          r.connection,
          r.trigger,
          r.settings,
          { ...(state.lastPolledAt !== undefined ? { lastPolledAt: state.lastPolledAt } : {}) },
          pin,
        );
        const seen = new Set(state.seen ?? []);
        const fresh = items.filter((i): i is { id: string; payload: Record<string, unknown> } => i.id !== undefined && !seen.has(i.id));
        const startNow = r.primed ? fresh.slice(0, MAX_RUNS_PER_POLL) : [];
        const problems: string[] = [];
        await this.deps.db.tx(r.tenant_id, async (q) => {
          for (const item of startNow) {
            let payload: Record<string, unknown>;
            try {
              payload = pick(item.payload, trigger.fields);
            } catch (e) {
              problems.push(`${item.id}: ${messageOf(e)}`);
              continue;
            }
            if (trigger.condition !== undefined && !(await this.deps.engine.payloadHolds(trigger.condition, trigger.fields, payload)))
              continue;
            await this.deps.engine.start(
              r.tenant_id,
              {
                workflow: r.workflow,
                definition: def,
                trigger: { type: 'connector', payload },
                actor: r.run_as as unknown as Actor,
                depth: 1,
              },
              q,
            );
            started++;
          }
          // Items over the per-poll limit stay unseen, so the next poll starts them.
          const handled = r.primed ? startNow.map((i) => i.id) : items.flatMap((i) => (i.id !== undefined ? [i.id] : []));
          const keep = [...(state.seen ?? []), ...handled].slice(-SEEN);
          await q
            .updateTable('ew.workflow_connector_triggers')
            .set({
              state: jsonb({ ...state, seen: keep, lastPolledAt: now.toISOString() }),
              primed: true,
              failures: 0,
              last_error: problems.length > 0 ? problems.join('; ').slice(0, 1000) : null,
              next_poll_at: at(fresh.length > startNow.length && r.primed ? 1 : interval),
            })
            .where('workflow', '=', r.workflow)
            .execute();
        });
      } catch (e) {
        await save({ failures: r.failures + 1, last_error: messageOf(e), next_poll_at: at(backoff(interval, r.failures + 1)) });
      }
    });
    return started;
  }

  /**
   * A delivery to a connector trigger's address. The connector checks it (signature, events) and
   * may answer instead (a URL challenge); each new item starts one run; repeated items start none.
   */
  async receiveConnector(
    tenantId: string,
    token: string,
    headers: Readonly<Record<string, string>>,
    body: string,
  ): Promise<{ respond?: unknown; started: number; repeated: number }> {
    const port = this.deps.connectors;
    if (!port) throw new DomainError('NOT_FOUND', 'No such webhook');
    if (Buffer.byteLength(body) > WEBHOOK_MAX_BYTES)
      throw new DomainError('VALIDATION_FAILED', `The body may be at most ${WEBHOOK_MAX_BYTES} bytes`);
    const row = await this.deps.db.tx(tenantId, (q) =>
      q.selectFrom('ew.workflow_connector_triggers').selectAll().where('token_hash', '=', tokenHash(token)).executeTakeFirst(),
    );
    if (!row) throw new DomainError('NOT_FOUND', 'No such webhook');
    const def = enabledWorkflows(await this.deps.components(tenantId)).find((w) => w.id === row.workflow)?.def;
    if (def?.trigger.type !== 'connector') throw new DomainError('NOT_FOUND', 'No such webhook');
    const trigger = def.trigger;
    const got = await port.webhook(tenantId, row.connection, row.trigger, { headers, body }, pinOf(trigger));
    if ('respond' in got) return { respond: got.respond, started: 0, repeated: 0 };
    let started = 0;
    let repeated = 0;
    await this.deps.db.tx(tenantId, async (q) => {
      for (const item of got.items.slice(0, MAX_RUNS_PER_POLL)) {
        const delivery = item.id !== undefined ? `item:${item.id.slice(0, 190)}` : undefined;
        if (delivery) {
          const seen = await q
            .selectFrom('ew.workflow_deliveries')
            .select('run_id')
            .where('workflow', '=', row.workflow)
            .where('delivery', '=', delivery)
            .executeTakeFirst();
          if (seen) {
            repeated++;
            continue;
          }
        }
        const payload = pick(item.payload, trigger.fields);
        if (trigger.condition !== undefined && !(await this.deps.engine.payloadHolds(trigger.condition, trigger.fields, payload))) continue;
        const runId = await this.deps.engine.start(
          tenantId,
          {
            workflow: row.workflow,
            definition: def,
            trigger: { type: 'connector', payload },
            actor: row.run_as as unknown as Actor,
            depth: 1,
          },
          q,
        );
        started++;
        if (delivery)
          await q
            .insertInto('ew.workflow_deliveries')
            .values({ tenant_id: tenantId, workflow: row.workflow, delivery, run_id: runId, received_at: this.clock.now() })
            .execute();
      }
    });
    return { started, repeated };
  }

  private box(): SecretBox {
    if (!this.deps.secrets) throw new DomainError('NOT_CONFIGURED', 'Webhooks need SECRETS_KEYS to be configured');
    return this.deps.secrets;
  }
}

function messageOf(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 1000);
}

/** Minutes until the next try after `failures` failures in a row: doubling, at most six hours. */
function backoff(interval: number, failures: number): number {
  return Math.min(interval * 2 ** Math.min(failures, 10), 360);
}

function newSecret(): string {
  return `whsec_${randomBytes(32).toString('base64url')}`;
}

/** The next fire time after `from`, or undefined if the schedule never fires again. */
export function nextFire(cron: string, timeZone: string, from: Date): Date | undefined {
  const job = new Cron(cron, { paused: true, timezone: timeZone });
  try {
    return job.nextRun(from) ?? undefined;
  } finally {
    job.stop();
  }
}

/** The declared fields of a JSON body, in engine form; others are dropped. Wrong types are errors. */
function pick(json: unknown, fields: Readonly<Record<string, 'text' | 'number' | 'money' | 'bool' | 'date'>>): Record<string, unknown> {
  const body = json !== null && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  const bad: string[] = [];
  for (const [k, t] of Object.entries(fields)) {
    const v = body[k];
    if (v === undefined || v === null) {
      out[k] = null;
      continue;
    }
    const num =
      typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? v : undefined;
    let ok: unknown;
    if (t === 'text' && typeof v === 'string') ok = v.slice(0, 10_000);
    else if (t === 'bool' && typeof v === 'boolean') ok = v;
    else if (t === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ok = v;
    else if (t === 'number') ok = num;
    else if (t === 'money' && typeof v === 'object') {
      const m = v as { amount?: unknown; currency?: unknown };
      const amount =
        typeof m.amount === 'number'
          ? String(m.amount)
          : typeof m.amount === 'string' && /^-?\d+(\.\d+)?$/.test(m.amount)
            ? m.amount
            : undefined;
      if (amount !== undefined && typeof m.currency === 'string' && /^[A-Z]{3}$/.test(m.currency)) ok = { amount, currency: m.currency };
    }
    if (ok === undefined) bad.push(`${k} is not a ${t}`);
    else out[k] = ok;
  }
  if (bad.length > 0) throw new DomainError('VALIDATION_FAILED', `The body does not fit the webhook: ${bad.join(', ')}`);
  return out;
}
