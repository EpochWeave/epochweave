import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Schedules: start the runs that are due. */
@Injectable()
export class SchedulesJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'schedules', everyMs: config.SCHEDULE_TICK_MS, failure: 'schedule tick failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const fired = await this.platform.triggers.fire();
    if (fired > 0) this.log.info({ fired }, 'schedules fired');
  }
}
