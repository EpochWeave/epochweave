import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

// So long at a stretch, so that stopping the worker does not wait for all records.
const STRETCH_MS = 5_000;

/** Calculations: existing records worked out again after one was added or changed (ADR 0048), in batches. */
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
    const until = Date.now() + STRETCH_MS;
    while (Date.now() < until && (await this.platform.recalculations.runNext()));
  }
}
