import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { PeriodicJob } from '../nest/periodic-job';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';

/** Permissions: changes the API could not apply to OpenFGA at once. */
@Injectable()
export class AuthzFlushJob extends PeriodicJob {
  constructor(
    @Inject(PLATFORM) private readonly platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    super({ name: 'authz', everyMs: config.AUTHZ_FLUSH_EVERY_MS, failure: 'permission flush failed' }, health, log);
  }

  protected async run(): Promise<void> {
    const r = await this.platform.access.flush();
    if (r.error) this.log.warn(r, 'permission changes not applied yet; will retry');
    else if (r.applied > 0) this.log.info(r, 'permission changes applied');
  }
}
