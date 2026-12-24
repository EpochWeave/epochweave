import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Cron } from 'croner';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { SecretBox } from '@ew/platform/secrets';
import type { TenantDatabase } from '@ew/platform/tenancy';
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
    await this.deps.db.withTenant(tenantId, async (c) => {
      const schedules = new Map(
        (
          await c.query<{ workflow: string; definition_hash: string; run_as: Actor; next_at: Date; cron: string; time_zone: string }>(
            'SELECT * FROM ew.workflow_schedules',
          )
        ).rows.map((r) => [r.workflow, r]),
      );
      const hooks = new Map(
        (
          await c.query<{ workflow: string; definition_hash: string; run_as: Actor }>(
            'SELECT workflow, definition_hash, run_as FROM ew.workflow_webhooks',
          )
        ).rows.map((r) => [r.workflow, r]),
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
          await c.query(
            `INSERT INTO ew.workflow_schedules (tenant_id, workflow, cron, time_zone, definition_hash, run_as, next_at, metadata_version)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
             ON CONFLICT (tenant_id, workflow) DO UPDATE SET cron = EXCLUDED.cron, time_zone = EXCLUDED.time_zone, definition_hash = EXCLUDED.definition_hash,
               run_as = EXCLUDED.run_as, next_at = EXCLUDED.next_at, metadata_version = EXCLUDED.metadata_version`,
            [tenantId, id, t.cron, tz, h, JSON.stringify(runAs), next.toISOString(), version],
          );
        } else if (t.type === 'webhook') {
          keepH.add(id);
          const old = hooks.get(id);
          if (old) {
            await c.query(
              'UPDATE ew.workflow_webhooks SET path = $2, definition_hash = $3, run_as = $4, metadata_version = $5 WHERE workflow = $1',
              [id, t.path, h, JSON.stringify(old.definition_hash === h ? old.run_as : actor), version],
            );
          } else if (this.deps.secrets) {
            await c.query(
              'INSERT INTO ew.workflow_webhooks (tenant_id, workflow, path, secret, definition_hash, run_as, metadata_version, rotated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
              [
                tenantId,
                id,
                t.path,
                this.deps.secrets.seal(newSecret(), secretContext(tenantId, id)),
                h,
                JSON.stringify(actor),
                version,
                now.toISOString(),
              ],
            );
          }
        }
      }
      for (const w of schedules.keys()) if (!keepS.has(w)) await c.query('DELETE FROM ew.workflow_schedules WHERE workflow = $1', [w]);
      for (const w of hooks.keys()) if (!keepH.has(w)) await c.query('DELETE FROM ew.workflow_webhooks WHERE workflow = $1', [w]);
      await c.query(
        `INSERT INTO ew.workflow_trigger_sync (tenant_id, metadata_version, synced_at) VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id) DO UPDATE SET metadata_version = GREATEST(ew.workflow_trigger_sync.metadata_version, EXCLUDED.metadata_version), synced_at = EXCLUDED.synced_at`,
        [tenantId, version, now.toISOString()],
      );
    });
  }

  /** Workspaces whose triggers lag their metadata (a sync was missed): sync them. */
  async heal(limit = 50): Promise<number> {
    const stale = (
      await this.deps.db.owner.query<{ tenant_id: string; version: number; actor: Actor }>(
        `SELECT m.tenant_id, m.version, v.actor FROM ew.workspace_metadata m
         JOIN ew.metadata_versions v ON v.tenant_id = m.tenant_id AND v.version = m.version
         LEFT JOIN ew.workflow_trigger_sync s ON s.tenant_id = m.tenant_id
         WHERE s.metadata_version IS NULL OR s.metadata_version < m.version
         ORDER BY m.tenant_id LIMIT $1`,
        [limit],
      )
    ).rows;
    for (const s of stale) await this.sync(s.tenant_id, s.version, s.actor);
    return stale.length;
  }

  /** Start runs for schedules that are due; each schedule fires once and moves to its next time. */
  async fire(limit = 50): Promise<number> {
    const c = await this.deps.db.owner.connect();
    let fired = 0;
    try {
      await c.query('BEGIN');
      const now = this.clock.now();
      const due = (
        await c.query<{ tenant_id: string; workflow: string; cron: string; time_zone: string; run_as: Actor; next_at: Date }>(
          'SELECT * FROM ew.workflow_schedules WHERE next_at <= $1 ORDER BY next_at LIMIT $2 FOR UPDATE SKIP LOCKED',
          [now.toISOString(), limit],
        )
      ).rows;
      for (const s of due) {
        const def = enabledWorkflows(await this.deps.components(s.tenant_id)).find((w) => w.id === s.workflow)?.def;
        // Missed times (downtime) fire once, not once per missed slot.
        const next = nextFire(s.cron, s.time_zone, now);
        if (def) {
          const trigger: RunTrigger = { type: 'schedule', scheduledAt: new Date(s.next_at).toISOString() };
          await this.deps.engine.start(s.tenant_id, { workflow: s.workflow, definition: def, trigger, actor: s.run_as, depth: 1 }, c);
          fired++;
        }
        if (next)
          await c.query('UPDATE ew.workflow_schedules SET next_at = $3, last_at = $4 WHERE tenant_id = $1 AND workflow = $2', [
            s.tenant_id,
            s.workflow,
            next.toISOString(),
            now.toISOString(),
          ]);
        else await c.query('DELETE FROM ew.workflow_schedules WHERE tenant_id = $1 AND workflow = $2', [s.tenant_id, s.workflow]);
      }
      await c.query('COMMIT');
      return fired;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  /** The signing secret and where to send requests, for whoever sets up the sender. */
  async webhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }> {
    const box = this.box();
    const r = await this.deps.db.withTenant(
      tenantId,
      async (c) =>
        (
          await c.query<{ path: string; secret: string; rotated_at: Date }>(
            'SELECT path, secret, rotated_at FROM ew.workflow_webhooks WHERE workflow = $1',
            [workflow],
          )
        ).rows[0],
    );
    if (!r) throw new DomainError('NOT_FOUND', `${workflow} has no webhook`);
    return { path: r.path, secret: box.open(r.secret, secretContext(tenantId, workflow)), rotatedAt: new Date(r.rotated_at).toISOString() };
  }

  async rotateWebhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }> {
    const box = this.box();
    const now = this.clock.now().toISOString();
    const n = await this.deps.db.withTenant(tenantId, (c) =>
      c.query('UPDATE ew.workflow_webhooks SET secret = $2, rotated_at = $3 WHERE workflow = $1', [
        workflow,
        box.seal(newSecret(), secretContext(tenantId, workflow)),
        now,
      ]),
    );
    if (n.rowCount === 0) throw new DomainError('NOT_FOUND', `${workflow} has no webhook`);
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
    const hook = await this.deps.db.withTenant(
      tenantId,
      async (c) =>
        (
          await c.query<{ workflow: string; secret: string; run_as: Actor }>(
            'SELECT workflow, secret, run_as FROM ew.workflow_webhooks WHERE path = $1',
            [path],
          )
        ).rows[0],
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
    return this.deps.db.withTenant(tenantId, async (c) => {
      if (delivery) {
        const seen = (
          await c.query<{ run_id: string }>('SELECT run_id FROM ew.workflow_deliveries WHERE workflow = $1 AND delivery = $2', [
            hook.workflow,
            delivery,
          ])
        ).rows[0];
        if (seen) return { runId: seen.run_id, duplicate: true };
      }
      const runId = await this.deps.engine.start(
        tenantId,
        { workflow: hook.workflow, definition: def, trigger: { type: 'webhook', payload }, actor: hook.run_as, depth: 1 },
        c,
      );
      if (delivery)
        await c.query('INSERT INTO ew.workflow_deliveries (tenant_id, workflow, delivery, run_id, received_at) VALUES ($1,$2,$3,$4,$5)', [
          tenantId,
          hook.workflow,
          delivery,
          runId,
          this.clock.now().toISOString(),
        ]);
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
