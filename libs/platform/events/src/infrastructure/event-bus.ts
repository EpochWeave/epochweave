import type { PoolClient } from 'pg';
import type { EventEnvelope } from '@ew/shared/contracts';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { systemClock, type Clock } from '@ew/shared/utils';
import type { EventRegistry } from '../domain/contracts';

/** A subscriber. Runs inside the tenant's transaction; its writes commit with the inbox row. */
export interface EventHandler {
  /** Stable name: renaming it makes every past event look new to it. */
  readonly name: string;
  readonly type: string;
  readonly version: number;
  handle(event: EventEnvelope, tx: PoolClient): Promise<void>;
}

export interface RelayResult {
  readonly published: number;
  readonly handled: number;
  readonly failed: number;
}

const MAX_ATTEMPTS = 8;

interface OutboxRow {
  id: string;
  tenant_id: string;
  type: string;
  version: number;
  occurred_at: Date;
  actor: EventEnvelope['actor'];
  payload: Record<string, unknown>;
}

function envelope(r: OutboxRow): EventEnvelope {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    type: r.type,
    version: r.version,
    occurredAt: new Date(r.occurred_at).toISOString(),
    actor: r.actor,
    payload: r.payload,
  };
}

/**
 * Moves events from the outbox to their handlers. The relay is a system process: it reads every
 * workspace's outbox through the owner pool (in production a dedicated relay role); each handler
 * then runs in that event's tenant transaction, under row-level security.
 * Delivery is at least once; the inbox makes handling exactly once.
 */
export class EventBus {
  private readonly handlers: EventHandler[] = [];

  constructor(
    private readonly db: TenantDatabase,
    private readonly registry: EventRegistry,
    private readonly clock: Clock = systemClock,
  ) {}

  subscribe(handler: EventHandler): this {
    if (this.handlers.some((h) => h.name === handler.name)) throw new Error(`Handler "${handler.name}" is registered twice`);
    if (!this.registry.get(handler.type, handler.version))
      throw new Error(`Handler "${handler.name}" listens to unknown event ${handler.type}@${handler.version}`);
    this.handlers.push(handler);
    return this;
  }

  /** Deliver up to `batch` unpublished events, oldest first. Safe to run in several processes. */
  async relay(batch = 100): Promise<RelayResult> {
    const c = await this.db.owner.connect();
    let published = 0;
    let handled = 0;
    let failed = 0;
    try {
      await c.query('BEGIN');
      const rows = (
        await c.query<OutboxRow>(
          'SELECT * FROM ew.outbox WHERE published_at IS NULL ORDER BY occurred_at, id LIMIT $1 FOR UPDATE SKIP LOCKED',
          [batch],
        )
      ).rows;
      for (const row of rows) {
        const event = envelope(row);
        const check = this.registry.validate(event.type, event.version, event.payload);
        for (const h of this.handlers.filter((x) => x.type === event.type && x.version === event.version)) {
          const r = check.ok ? await this.deliver(h, event) : { ok: false as const, error: `invalid payload: ${check.error}` };
          if (r.ok) handled += r.ran ? 1 : 0;
          else {
            failed++;
            await this.recordFailure(c, h.name, event.id, r.error);
          }
        }
        await c.query('UPDATE ew.outbox SET published_at = $2 WHERE id = $1', [row.id, this.clock.now().toISOString()]);
        published++;
      }
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
    return { published, handled, failed };
  }

  /** Retry failed deliveries whose backoff has passed. After 8 attempts a delivery is dead. */
  async retryFailed(): Promise<RelayResult> {
    const due = (
      await this.db.owner.query<OutboxRow & { handler: string }>(
        'SELECT f.handler, o.* FROM ew.event_failures f JOIN ew.outbox o ON o.id = f.event_id WHERE NOT f.dead AND f.next_attempt_at <= $1 ORDER BY f.next_attempt_at',
        [this.clock.now().toISOString()],
      )
    ).rows;
    let handled = 0;
    let failed = 0;
    for (const row of due) {
      const h = this.handlers.find((x) => x.name === row.handler);
      if (!h) continue;
      const r = await this.deliver(h, envelope(row));
      if (r.ok) {
        handled++;
        await this.db.owner.query('DELETE FROM ew.event_failures WHERE handler = $1 AND event_id = $2', [h.name, row.id]);
      } else {
        failed++;
        const c = await this.db.owner.connect();
        try {
          await this.recordFailure(c, h.name, row.id, r.error);
        } finally {
          c.release();
        }
      }
    }
    return { published: 0, handled, failed };
  }

  private async deliver(h: EventHandler, event: EventEnvelope): Promise<{ ok: true; ran: boolean } | { ok: false; error: string }> {
    try {
      const ran = await this.db.withTenant(event.tenantId, async (tx) => {
        const fresh = await tx.query(
          'INSERT INTO ew.inbox (tenant_id, handler, event_id, processed_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
          [event.tenantId, h.name, event.id, this.clock.now().toISOString()],
        );
        if (fresh.rowCount !== 1) return false;
        await h.handle(event, tx);
        return true;
      });
      return { ok: true, ran };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async recordFailure(c: PoolClient, handler: string, eventId: string, error: string): Promise<void> {
    const prev =
      (
        await c.query<{ attempts: number }>('SELECT attempts FROM ew.event_failures WHERE handler = $1 AND event_id = $2', [
          handler,
          eventId,
        ])
      ).rows[0]?.attempts ?? 0;
    const attempts = prev + 1;
    const delayMs = Math.min(2 ** attempts * 1000, 3_600_000);
    await c.query(
      `INSERT INTO ew.event_failures (handler, event_id, attempts, last_error, next_attempt_at, dead) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (handler, event_id) DO UPDATE SET attempts = $3, last_error = $4, next_attempt_at = $5, dead = $6`,
      [
        handler,
        eventId,
        attempts,
        error.slice(0, 2000),
        new Date(this.clock.now().getTime() + delayMs).toISOString(),
        attempts >= MAX_ATTEMPTS,
      ],
    );
  }
}
