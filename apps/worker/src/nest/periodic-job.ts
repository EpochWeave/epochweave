import type { BeforeApplicationShutdown, OnApplicationBootstrap } from '@nestjs/common';
import type { Logger } from 'pino';
import type { WorkerHealth } from '../health';
import { PeriodicTask } from '../periodic-task';

export interface JobSettings {
  /** The name health and metrics report it under. */
  readonly name: string;
  readonly everyMs: number;
  /** What the log says when a run fails. */
  readonly failure: string;
}

/**
 * A worker loop: runs every `everyMs` from start-up, never overlapping itself, and stops (after
 * the run in progress) when the worker shuts down. Each clean run shows in health and metrics.
 */
export abstract class PeriodicJob implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly task: PeriodicTask;

  protected constructor(
    settings: JobSettings,
    protected readonly health: WorkerHealth,
    protected readonly log: Logger,
  ) {
    this.task = new PeriodicTask(
      async () => {
        await this.run();
        health.ok(settings.name);
      },
      settings.everyMs,
      (e) => {
        health.failed(settings.name);
        log.error({ err: e }, settings.failure);
      },
    );
  }

  protected abstract run(): Promise<void>;

  onApplicationBootstrap(): void {
    this.task.start();
  }

  beforeApplicationShutdown(): Promise<void> {
    return this.task.stop();
  }
}
