import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Connector triggers that poll their service (ADR 0038): check the due ones and start runs for new items. */
@Injectable()
export class ConnectorPollJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'connector-poll', everyMs: config.CONNECTOR_POLL_TICK_MS, failure: 'connector poll failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const started = await this.platform.triggers.pollConnectors();
    if (started > 0) this.log.info({ started }, 'connector triggers started runs');
  }
}
