import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Files (ADR 0046): pictures to prepare, copies for sandboxes, and storage to empty. */
@Injectable()
export class FilesJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'files', everyMs: config.FILES_TICK_MS, failure: 'file work failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const r = await this.platform.files.tick();
    if (r.handled > 0) this.log.debug(r, 'files handled');
  }
}
