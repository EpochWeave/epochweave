import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Calculations: existing records worked out again after one was added or changed (ADR 0048), a batch each time. */
@Injectable()
export class RecalculationsJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'recalculations', everyMs: config.RECALCULATIONS_TICK_MS, failure: 'working records out again failed' }, health, log);
  }

  protected async run(): Promise<void> {
    if (await this.platform.recalculations.runNext()) this.log.debug('a batch of records was worked out again');
  }
}
