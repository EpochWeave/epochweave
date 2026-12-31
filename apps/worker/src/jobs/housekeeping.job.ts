import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Sign-in steps that ran out long ago (ADR 0064). */
@Injectable()
export class HousekeepingJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'housekeeping', everyMs: config.HOUSEKEEPING_EVERY_MS, failure: 'housekeeping failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const deleted = await this.platform.housekeeping.sweep();
    if (deleted > 0) this.log.info({ deleted }, 'expired sign-in steps deleted');
  }
}
