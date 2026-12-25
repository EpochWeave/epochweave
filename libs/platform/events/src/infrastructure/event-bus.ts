import type { PoolClient } from 'pg';
import type { EventEnvelope } from '@ew/shared/contracts';
import type { Query, TableRow, TenantDatabase } from '@ew/platform/tenancy';
import { systemClock, type Clock } from '@ew/shared/utils';
import type { EventRegistry } from '../domain/contracts';

/** A subscriber. Runs inside the tenant's transaction; its writes commit with the inbox row. */
export interface EventHandler {
  /** Stable name: renaming it makes every past event look new to it. */
  readonly name: string;
  readonly type: string;
  readonly version: number;
  handle(event: EventEnvelope, q: Query, tx: PoolClient): Promise<void>;
}

export interface RelayResult {
  readonly published: number;
  readonly handled: number;
  readonly failed: number;
}

const MAX_ATTEMPTS = 8;

function envelope(r: TableRow<'ew.outbox'>): EventEnvelope {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    type: r.type,
    version: r.version,
    occurredAt: new Date(r.occurred_at).toISOString(),
    actor: r.actor as EventEnvelope['actor'],
    payload: r.payload as Record<string, unknown>,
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
    let published = 0;
    let handled = 0;
    let failed = 0;
    await this.db.ownerTx(async (q) => {
      const rows = await q
        .selectFrom('ew.outbox')
        .selectAll()
        .where('published_at', 'is', null)
        .orderBy('occurred_at')
        .orderBy('id')
        .limit(batch)
        .forUpdate()
        .skipLocked()
        .execute();
      for (const row of rows) {
        const event = envelope(row);
        const check = this.registry.validate(event.type, event.version, event.payload);
        for (const h of this.handlers.filter((x) => x.type === event.type && x.version === event.version)) {
          const r = check.ok ? await this.deliver(h, event) : { ok: false as const, error: `invalid payload: ${check.error}` };
          if (r.ok) handled += r.ran ? 1 : 0;
          else {
            failed++;
            await this.recordFailure(q, h.name, event.id, r.error);
          }
        }
        await q.updateTable('ew.outbox').set({ published_at: this.clock.now() }).where('id', '=', row.id).execute();
        published++;
      }
    });
    return { published, handled, failed };
  }

  /** Retry failed deliveries whose backoff has passed. After 8 attempts a delivery is dead. */
  async retryFailed(): Promise<RelayResult> {
    const q = this.db.ownerDb;
    const due = await q
      .selectFrom('ew.event_failures as f')
      .innerJoin('ew.outbox as o', 'o.id', 'f.event_id')
      .selectAll('o')
      .select('f.handler')
      .where('f.dead', '=', false)
      .where('f.next_attempt_at', '<=', this.clock.now())
      .orderBy('f.next_attempt_at')
      .execute();
    let handled = 0;
    let failed = 0;
    for (const row of due) {
      const h = this.handlers.find((x) => x.name === row.handler);
      if (!h) continue;
      const r = await this.deliver(h, envelope(row));
      if (r.ok) {
        handled++;
        await q.deleteFrom('ew.event_failures').where('handler', '=', h.name).where('event_id', '=', row.id).execute();
      } else {
        failed++;
        await this.recordFailure(q, h.name, row.id, r.error);
      }
    }
    return { published: 0, handled, failed };
  }

  private async deliver(h: EventHandler, event: EventEnvelope): Promise<{ ok: true; ran: boolean } | { ok: false; error: string }> {
    try {
      const ran = await this.db.tx(event.tenantId, async (q, client) => {
        const fresh = await q
          .insertInto('ew.inbox')
          .values({ tenant_id: event.tenantId, handler: h.name, event_id: event.id, processed_at: this.clock.now() })
          .onConflict((oc) => oc.doNothing())
          .executeTakeFirst();
        if (fresh.numInsertedOrUpdatedRows !== 1n) return false;
        await h.handle(event, q, client);
        return true;
      });
      return { ok: true, ran };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Count a failed delivery and schedule its retry with exponential backoff, up to an hour. */
  private async recordFailure(q: Query, handler: string, eventId: string, error: string): Promise<void> {
    const prev = await q
      .selectFrom('ew.event_failures')
      .select('attempts')
      .where('handler', '=', handler)
      .where('event_id', '=', eventId)
      .executeTakeFirst();
    const attempts = (prev?.attempts ?? 0) + 1;
    const failure = {
      attempts,
      last_error: error.slice(0, 2000),
      next_attempt_at: new Date(this.clock.now().getTime() + Math.min(2 ** attempts * 1000, 3_600_000)),
      dead: attempts >= MAX_ATTEMPTS,
    };
    await q
      .insertInto('ew.event_failures')
      .values({ handler, event_id: eventId, ...failure })
      .onConflict((oc) => oc.columns(['handler', 'event_id']).doUpdateSet(failure))
      .execute();
  }
}
