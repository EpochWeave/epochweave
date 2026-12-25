import { Logger, type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker-module';

/**
 * The worker as a Nest application context: no HTTP server, just the jobs' lifecycle. Nest's own
 * start-up lines stay out of the log; the worker logs through pino.
 */
export async function createWorker(deps: Parameters<typeof WorkerModule.with>[0]): Promise<INestApplicationContext> {
  Logger.overrideLogger(false);
  const app = await NestFactory.createApplicationContext(WorkerModule.with(deps));
  await app.init();
  return app;
}
