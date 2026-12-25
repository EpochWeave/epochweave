import { Inject, Injectable, type BeforeApplicationShutdown, type OnApplicationBootstrap } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { CONFIG, LOG, PLATFORM } from '../nest/tokens';
import { RelayLoop } from '../relay-loop';

/** The task name readiness watches. */
export const RELAY_TASK = 'relay';

/** Events: record changes reach their handlers, which start workflows. */
@Injectable()
export class RelayJob implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly loop: RelayLoop;

  constructor(
    @Inject(PLATFORM) platform: Platform,
    @Inject(CONFIG) config: WorkerConfig,
    @Inject(WorkerHealth) health: WorkerHealth,
    @Inject(LOG) log: Logger,
  ) {
    const relayed = health.metrics.counter('ew_relay_events_total', 'Events relayed, by outcome');
    this.loop = new RelayLoop(platform.events, {
      idleMs: config.RELAY_IDLE_MS,
      retryEveryMs: config.RELAY_RETRY_EVERY_MS,
      batch: config.RELAY_BATCH,
      onRound: (r) => {
        health.ok(RELAY_TASK);
        relayed.inc({ outcome: 'published' }, r.published);
        relayed.inc({ outcome: 'handled' }, r.handled);
        relayed.inc({ outcome: 'failed' }, r.failed);
        if (r.published + r.handled + r.failed > 0) log.info(r, 'relay round');
      },
      onError: (e) => {
        health.failed(RELAY_TASK);
        log.error({ err: e }, 'relay round failed');
      },
    });
  }

  onApplicationBootstrap(): void {
    this.loop.start();
  }

  beforeApplicationShutdown(): Promise<void> {
    return this.loop.stop();
  }
}
