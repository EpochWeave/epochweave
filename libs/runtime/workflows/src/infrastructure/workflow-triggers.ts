import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Cron } from 'croner';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { SecretBox } from '@ew/platform/secrets';
import { sql } from 'kysely';
import { jsonb, type TenantDatabase } from '@ew/platform/tenancy';
import { workflowPropsSchema, type Actor, type WorkflowProps } from '@ew/shared/contracts';
import { DomainError, stableStringify, systemClock, type Clock } from '@ew/shared/utils';
import type { RunTrigger, WorkflowEngine } from './workflow-engine';

/** Signed webhook requests older or newer than this are refused (replay protection). */
export const WEBHOOK_TOLERANCE_MS = 5 * 60_000;
export const WEBHOOK_MAX_BYTES = 256 * 1024;

export interface TriggerDeps {
  readonly db: TenantDatabase;
  readonly engine: WorkflowEngine;
  readonly components: (tenantId: string) => Promise<ReadonlyMap<string, ResolvedComponent>>;
  readonly timeZone: (tenantId: string) => Promise<string>;
  /** Seals webhook secrets at rest. Without it webhook triggers are refused. */
  readonly secrets?: SecretBox;
  readonly clock?: Clock;
}

const hash = (w: WorkflowProps): string => createHash('sha256').update(stableStringify(w)).digest('hex');
const secretContext = (tenantId: string, workflow: string): string => `tenant/${tenantId}/webhook/${workflow}`;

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
      const keepS = new Set<string>();
      const keepH = new Set<string>();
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
    const stale = await this.deps.db.ownerDb
      .selectFrom('ew.workspace_metadata as m')
      .innerJoin('ew.metadata_versions as v', (j) => j.onRef('v.tenant_id', '=', 'm.tenant_id').onRef('v.version', '=', 'm.version'))
      .leftJoin('ew.workflow_trigger_sync as s', 's.tenant_id', 'm.tenant_id')
      .select(['m.tenant_id', 'm.version', 'v.actor'])
      .where((eb) => eb.or([eb('s.metadata_version', 'is', null), eb('s.metadata_version', '<', eb.ref('m.version'))]))
      .orderBy('m.tenant_id')
      .limit(limit)
      .execute();
    for (const s of stale) await this.sync(s.tenant_id, s.version, s.actor as unknown as Actor);
    return stale.length;
  }

  /** Start runs for schedules that are due; each schedule fires once and moves to its next time. */
  async fire(limit = 50): Promise<number> {
    let fired = 0;
    return this.deps.db.ownerTx(async (q) => {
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
        const def = enabledWorkflows(await this.deps.components(s.tenant_id)).find((w) => w.id === s.workflow)?.def;
        // Missed times (downtime) fire once, not once per missed slot.
        const next = nextFire(s.cron, s.time_zone, now);
        if (def) {
          const trigger: RunTrigger = { type: 'schedule', scheduledAt: new Date(s.next_at).toISOString() };
          const actor = s.run_as as unknown as Actor;
          await this.deps.engine.start(s.tenant_id, { workflow: s.workflow, definition: def, trigger, actor, depth: 1 }, q);
          fired++;
        }
        const schedule = q.updateTable('ew.workflow_schedules').where('tenant_id', '=', s.tenant_id).where('workflow', '=', s.workflow);
        if (next) await schedule.set({ next_at: next, last_at: now }).execute();
        else await q.deleteFrom('ew.workflow_schedules').where('tenant_id', '=', s.tenant_id).where('workflow', '=', s.workflow).execute();
      }
      return fired;
    });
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

  private box(): SecretBox {
    if (!this.deps.secrets) throw new DomainError('NOT_CONFIGURED', 'Webhooks need SECRETS_KEYS to be configured');
    return this.deps.secrets;
  }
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
