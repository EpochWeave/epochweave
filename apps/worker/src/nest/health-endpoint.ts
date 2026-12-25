import type { Server } from 'node:http';
import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import type { WorkerConfig } from '../config';
import { healthServer, WorkerHealth } from '../health';
import { RELAY_TASK } from '../jobs/relay.job';
import { CONFIG } from './tokens';

/**
 * /health/live, /health/ready and /metrics, when HEALTH_PORT is set. Ready while the relay
 * finishes rounds: it runs at least every retry interval even when idle.
 */
@Injectable()
export class HealthEndpoint implements OnApplicationBootstrap, OnApplicationShutdown {
  private server: Server | undefined;

  constructor(
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(WorkerHealth) private readonly health: WorkerHealth,
  ) {}

  onApplicationBootstrap(): void {
    const c = this.config;
    if (c.HEALTH_PORT === undefined) return;
    this.server = healthServer({
      port: c.HEALTH_PORT,
      host: c.HEALTH_HOST,
      ...(c.METRICS_TOKEN !== undefined ? { metricsToken: c.METRICS_TOKEN } : {}),
      ready: () => this.health.ready(RELAY_TASK, Math.max(60_000, 3 * c.RELAY_RETRY_EVERY_MS)),
      metrics: this.health.metrics,
    });
  }

  onApplicationShutdown(): void {
    this.server?.close();
  }
}
