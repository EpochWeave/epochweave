import type { TenantDatabase } from '@ew/platform/tenancy';
import type { Clock } from '@ew/shared/utils';
import { sql } from 'kysely';

const DAY_MS = 86_400_000;
/** Small enough that a delete never holds up the work beside it. */
const BATCH = 5_000;
/** What one sweep deletes at most from each table; the next sweep goes on from there. */
const BATCHES = 200;

export interface Swept {
  readonly events: number;
  readonly handled: number;
  readonly deliveries: number;
  readonly signIns: number;
}

/**
 * Deletes what only the platform itself kept, once nothing can ask for it again: events that every
 * handler had, and sign-in steps that ran out. What people can see (records, the audit log, runs,
 * notifications) is never touched.
 */
export class Housekeeping {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock,
  ) {}

  async sweep(keepDays: number): Promise<Swept> {
    const before = new Date(this.clock.now().getTime() - keepDays * DAY_MS);
    const { systemDb, appDb } = this.db;
    // An event whose delivery failed is still tried again, or shown to staff.
    const events = await inBatches(async () => {
      const r = await sql`
        DELETE FROM ew.outbox WHERE id IN (
          SELECT o.id FROM ew.outbox o
           WHERE o.published_at < ${before} AND NOT EXISTS (SELECT FROM ew.event_failures f WHERE f.event_id = o.id)
           ORDER BY o.published_at LIMIT ${BATCH})`.execute(systemDb);
      return r.numAffectedRows;
    });
    // What was handled is remembered for as long as its event could come again.
    const handled = await inBatches(async () => {
      const r = await sql`
        DELETE FROM ew.inbox WHERE (handler, event_id) IN (
          SELECT i.handler, i.event_id FROM ew.inbox i
           WHERE i.processed_at < ${before} AND NOT EXISTS (SELECT FROM ew.outbox o WHERE o.id = i.event_id)
           ORDER BY i.processed_at LIMIT ${BATCH})`.execute(systemDb);
      return r.numAffectedRows;
    });
    const deliveries = await inBatches(async () => {
      const r = await sql`
        DELETE FROM ew.workflow_deliveries WHERE (tenant_id, workflow, delivery) IN (
          SELECT tenant_id, workflow, delivery FROM ew.workflow_deliveries
           WHERE received_at < ${before} ORDER BY received_at LIMIT ${BATCH})`.execute(systemDb);
      return r.numAffectedRows;
    });
    let signIns = 0;
    for (const table of ['ew.password_resets', 'ew.mfa_challenges', 'ew.oidc_states'] as const) {
      const r = await appDb.deleteFrom(table).where('expires_at', '<', before).executeTakeFirst();
      signIns += Number(r.numDeletedRows);
    }
    return { events, handled, deliveries, signIns };
  }
}

async function inBatches(remove: () => Promise<bigint | undefined>): Promise<number> {
  let total = 0;
  for (let i = 0; i < BATCHES; i++) {
    const n = Number((await remove()) ?? 0n);
    total += n;
    if (n < BATCH) break;
  }
  return total;
}
