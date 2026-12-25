import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Workflows: new, woken and due runs. */
@Injectable()
export class WorkflowsJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'workflows', everyMs: config.WORKFLOW_TICK_MS, failure: 'workflow tick failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const r = await this.platform.workflows.tick();
    if (r.ran > 0) this.log.debug(r, 'workflow runs');
  }
}
