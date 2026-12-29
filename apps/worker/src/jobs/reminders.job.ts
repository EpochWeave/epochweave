import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Reminders of dates in records, once a day in each workspace's morning. */
@Injectable()
export class RemindersJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'reminders', everyMs: config.REMINDERS_EVERY_MS, failure: 'sending reminders failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const workspaces = await this.platform.remind();
    if (workspaces > 0) this.log.info({ workspaces }, 'reminders sent');
  }
}
