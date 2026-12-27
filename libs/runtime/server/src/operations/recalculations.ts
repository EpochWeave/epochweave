import type { Actor } from '@ew/shared/contracts';
import type { CommandContext } from '@ew/platform/commands';
import type { ObjectModel, RecordContext, RecordJson, RecordRepository } from '@ew/platform/data';
import { jsonb, type Query, type TenantDatabase } from '@ew/platform/tenancy';
import { isDomainError, toError, type Clock } from '@ew/shared/utils';

/** Records one worker turn works through. */
const BATCH = 50;
const MAX_ATTEMPTS = 5;

export interface RecalculationStatus {
  readonly object: string;
  readonly done: number;
  readonly total: number | null;
  readonly running: boolean;
  /** Records that keep their old value, and why the first of them could not be worked out. */
  readonly failed: number;
  readonly error: string | null;
}

interface Deps {
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly records: Pick<RecordRepository, 'list' | 'count'>;
  readonly models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  readonly access: (tenantId: string, actor: Actor) => CommandContext['access'];
  /** Work one record out again, and say whether that changed it. */
  readonly recalculate: (ctx: CommandContext, m: ObjectModel, r: RecordJson) => Promise<boolean>;
  /** The objects whose calculations sum the records of this one. */
  readonly summing: (tenantId: string, object: string) => Promise<readonly string[]>;
}

/** Ask for all records of these objects to be worked out again, in the caller's transaction. A running request starts over. */
export async function requestRecalculation(q: Query, tenantId: string, objects: readonly string[], actor: Actor, at: Date): Promise<void> {
  if (objects.length === 0) return;
  const fresh = { after: null, total: null, done: 0, changed: false, failed: 0, error: null, attempts: 0, running: true };
  await q
    .insertInto('ew.recalculations')
    .values(objects.map((object) => ({ tenant_id: tenantId, object, ...fresh, requested_by: jsonb(actor), touched_at: at })))
    .onConflict((c) => c.columns(['tenant_id', 'object']).doUpdateSet({ ...fresh, requested_by: jsonb(actor), touched_at: at }))
    .execute();
}

/**
 * Works existing records out after a calculation was added or changed (ADR 0048), a batch at a time. How
 * far it is stands in the database, so another worker goes on where one stopped. It writes no events.
 */
export class Recalculations {
  constructor(private readonly deps: Deps) {}

  async status(tenantId: string): Promise<RecalculationStatus[]> {
    return this.deps.db.tx(tenantId, (q) =>
      q.selectFrom('ew.recalculations').select(['object', 'done', 'total', 'running', 'failed', 'error']).orderBy('object').execute(),
    );
  }

  /** Work through the next batch of the request that waited longest, and say whether there was one. */
  async runNext(): Promise<boolean> {
    let unexpected: unknown;
    const found = await this.deps.db.ownerTx(async (q) => {
      const request = await q
        .selectFrom('ew.recalculations')
        .selectAll()
        .where('running', '=', true)
        .where('tenant_id', 'not in', q.selectFrom('ew.tenants').select('id').where('suspended_at', 'is not', null))
        .orderBy('touched_at')
        .limit(1)
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (!request) return false;
      const mine = q
        .updateTable('ew.recalculations')
        .where('tenant_id', '=', request.tenant_id)
        .where('object', '=', request.object)
        .set({ touched_at: this.deps.clock.now() });
      try {
        const batch = await this.batch(request);
        const changed = request.changed || batch.changed;
        await mine
          .set({
            after: batch.next ?? null,
            total: batch.total,
            done: request.done + batch.done,
            changed,
            failed: request.failed + batch.failed,
            error: request.error ?? batch.error ?? null,
            running: batch.next !== undefined,
            attempts: 0,
          })
          .execute();
        if (batch.next === undefined && changed) {
          const summing = await this.deps.summing(request.tenant_id, request.object);
          await requestRecalculation(q, request.tenant_id, summing, request.requested_by as Actor, this.deps.clock.now());
        }
      } catch (e) {
        unexpected = e;
        const attempts = request.attempts + 1;
        await mine
          .set(
            attempts < MAX_ATTEMPTS
              ? { attempts }
              : { running: false, error: 'Something went wrong on our side. Save the calculation again.' },
          )
          .execute();
      }
      return true;
    });
    if (unexpected !== undefined) throw toError(unexpected);
    return found;
  }

  private async batch(request: {
    readonly tenant_id: string;
    readonly object: string;
    readonly after: string | null;
    readonly total: number | null;
    readonly requested_by: unknown;
  }): Promise<{ next?: string; total: number; done: number; failed: number; changed: boolean; error?: string }> {
    const tenantId = request.tenant_id;
    const actor = request.requested_by as Actor;
    const m = (await this.deps.models(tenantId)).get(request.object);
    if (!m) return { total: 0, done: 0, failed: 0, changed: false };
    const rc: RecordContext = { tenantId, actor };
    const ctx: CommandContext = { ...rc, access: this.deps.access(tenantId, actor) };
    const total = request.total ?? (await this.deps.records.count(rc, m)).total;
    const page = await this.deps.records.list(rc, m, { limit: BATCH, ...(request.after !== null ? { after: request.after } : {}) });
    let failed = 0;
    let changed = false;
    let error: string | undefined;
    for (const r of page.records) {
      try {
        changed = (await this.one(ctx, m, r)) || changed;
      } catch (e) {
        if (!isDomainError(e)) throw e;
        // Whoever saved it meanwhile worked it out too.
        if (e.code === 'VERSION_CONFLICT') continue;
        failed += 1;
        error ??= e.message;
      }
    }
    return {
      ...(page.next !== undefined ? { next: page.next } : {}),
      total,
      done: page.records.length,
      failed,
      changed,
      ...(error !== undefined ? { error } : {}),
    };
  }

  /** Each record commits by itself, so one that fails leaves the others. Nothing that listens to changes starts. */
  private one(ctx: CommandContext, m: ObjectModel, r: RecordJson): Promise<boolean> {
    return this.deps.db.joined(ctx.tenantId, { holdEvents: true }, () => this.deps.recalculate(ctx, m, r));
  }
}
