import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Workspaces whose owners asked for deletion and whose waiting period ended (ADR 0034). */
@Injectable()
export class WorkspacePurgeJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'purge', everyMs: config.PURGE_EVERY_MS, failure: 'workspace deletion failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const deleted = await this.platform.lifecycle.purgeDue();
    if (deleted.length > 0) this.log.info({ deleted }, 'workspaces deleted');
  }
}
