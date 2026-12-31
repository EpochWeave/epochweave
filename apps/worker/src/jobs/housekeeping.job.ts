import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Delivered events and expired sign-in steps, once they are old (ADR 0064). */
@Injectable()
export class HousekeepingJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'housekeeping', everyMs: config.HOUSEKEEPING_EVERY_MS, failure: 'housekeeping failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const swept = await this.platform.housekeeping.sweep(this.config.KEEP_EVENTS_DAYS);
    if (Object.values(swept).some((n) => n > 0)) this.log.info(swept, 'old events and sign-in steps deleted');
  }
}
