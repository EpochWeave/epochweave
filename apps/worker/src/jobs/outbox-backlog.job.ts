import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Logger } from 'pino';
import type { Gauge } from '@ew/runtime/observability';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** How many events wait to be relayed and how old the oldest is, for alerts. */
@Injectable()
export class OutboxBacklogJob extends PeriodicJob {
  private readonly waiting: Gauge;
  private readonly oldest: Gauge;

  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'backlog', everyMs: config.BACKLOG_EVERY_MS, failure: 'outbox backlog check failed' }, health, log);
    this.waiting = health.metrics.gauge('ew_outbox_backlog', 'Events waiting to be relayed');
    this.oldest = health.metrics.gauge('ew_outbox_oldest_seconds', 'Age of the oldest event waiting to be relayed');
  }

  protected async run(): Promise<void> {
    const r = await this.platform.db.systemDb
      .selectFrom('ew.outbox')
      .select((eb) => [
        eb.fn.countAll<string>().as('waiting'),
        sql<number | null>`extract(epoch FROM now() - min(occurred_at))::float8`.as('oldest'),
      ])
      .where('published_at', 'is', null)
      .executeTakeFirst();
    this.waiting.set(Number(r?.waiting ?? 0));
    this.oldest.set(r?.oldest ?? 0);
  }
}
