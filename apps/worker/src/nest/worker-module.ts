import { Module, type DynamicModule } from '@nestjs/common';
import type { Logger } from 'pino';
import { Metrics, poolMetrics } from '@ew/runtime/observability';
import type { Platform } from '@ew/runtime/server';
import type { WorkerConfig } from '../config';
import { WorkerHealth } from '../health';
import { AuthzFlushJob } from '../jobs/authz-flush.job';
import { ConnectorPollJob } from '../jobs/connector-poll.job';
import { ExchangeRatesJob } from '../jobs/exchange-rates.job';
import { FilesJob } from '../jobs/files.job';
import { OutboxBacklogJob } from '../jobs/outbox-backlog.job';
import { HousekeepingJob } from '../jobs/housekeeping.job';
import { RelayJob } from '../jobs/relay.job';
import { RecalculationsJob } from '../jobs/recalculations.job';
import { RemindersJob } from '../jobs/reminders.job';
import { SampleDataJob } from '../jobs/sample-data.job';
import { SchedulesJob } from '../jobs/schedules.job';
import { TriggerHealJob } from '../jobs/trigger-heal.job';
import { WorkflowsJob } from '../jobs/workflows.job';
import { WorkspacePurgeJob } from '../jobs/workspace-purge.job';
import { HealthEndpoint } from './health-endpoint';
import { PlatformLifecycle } from './platform-lifecycle';
import { CONFIG, LOG, PLATFORM } from './tokens';

/** Every background loop. Each starts when the worker boots and stops before the pools close. */
export const WORKER_JOBS = [
  RelayJob,
  WorkflowsJob,
  SchedulesJob,
  ConnectorPollJob,
  TriggerHealJob,
  AuthzFlushJob,
  ExchangeRatesJob,
  WorkspacePurgeJob,
  RecalculationsJob,
  SampleDataJob,
  FilesJob,
  RemindersJob,
  OutboxBacklogJob,
  HousekeepingJob,
] as const;

/** The worker's Nest shell: wiring and lifecycle only. All behaviour lives in the platform libraries. */
@Module({})
export class WorkerModule {
  static with(deps: { platform: Platform; config: WorkerConfig; log: Logger; metrics?: Metrics }): DynamicModule {
    const health = new WorkerHealth(deps.metrics ?? new Metrics());
    poolMetrics(health.metrics, { system: deps.platform.db.system, app: deps.platform.db.app });
    return {
      module: WorkerModule,
      providers: [
        { provide: PLATFORM, useValue: deps.platform },
        { provide: CONFIG, useValue: deps.config },
        { provide: LOG, useValue: deps.log },
        { provide: WorkerHealth, useValue: health },
        ...WORKER_JOBS,
        HealthEndpoint,
        PlatformLifecycle,
      ],
    };
  }
}
