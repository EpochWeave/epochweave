import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Re-sync the workflow triggers of workspaces that missed a metadata change. */
@Injectable()
export class TriggerHealJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'heal', everyMs: config.TRIGGER_HEAL_MS, failure: 'trigger heal failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const healed = await this.platform.triggers.heal();
    if (healed > 0) this.log.warn({ healed }, 'workflow triggers re-synced');
  }
}
