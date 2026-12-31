import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** A workspace with many runs lets others in after this many. */
const RUNS_PER_TURN = 20;

/** Workflows: new, woken and due runs. */
@Injectable()
export class WorkflowsJob extends PeriodicJob {
  private readonly lanes: number;

  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'workflows', everyMs: config.WORKFLOW_TICK_MS, failure: 'workflow tick failed' }, health, log);
    this.lanes = config.WORKFLOW_LANES;
  }

  protected async run(): Promise<void> {
    const { taken, done } = await this.platform.workflows.take({ lanes: this.lanes, runs: RUNS_PER_TURN });
    if (taken > 0) this.log.debug({ taken }, 'workflow runs');
    // Not waited for: the next workspace's runs must not wait for a slow one of this turn.
    done.catch((e: unknown) => {
      this.health.failed('workflows');
      this.log.error({ err: e }, 'a workflow run broke off');
    });
  }

  override async beforeApplicationShutdown(): Promise<void> {
    await super.beforeApplicationShutdown();
    await this.platform.workflows.settled();
  }
}
