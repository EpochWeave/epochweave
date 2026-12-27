import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Sample data: requests to load, reset or remove it (ADR 0045). */
@Injectable()
export class SampleDataJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'sampleData', everyMs: config.SAMPLE_DATA_TICK_MS, failure: 'sample data request failed' }, health, log);
  }

  protected async run(): Promise<void> {
    if (await this.platform.sampleData.runNext()) this.log.info('sample data request carried out');
  }
}
