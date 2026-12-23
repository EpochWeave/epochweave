import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { ApiConfig } from '../config';
import type { Platform } from '@ew/runtime/server';
import { AppModule } from './app-module';
import { ErrorFilter } from './errors';

export async function createApp(
  platform: Platform,
  config: Pick<ApiConfig, 'AUTH_RATE_LIMIT'>,
  log: (e: unknown) => void,
): Promise<NestFastifyApplication> {
  // Nest's own console logger stays off; the API logs through pino.
  Logger.overrideLogger(false);
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.with(platform, config),
    new FastifyAdapter({ bodyLimit: 2 * 1024 * 1024, trustProxy: true }),
  );
  app.useGlobalFilters(new ErrorFilter(log));
  app.enableShutdownHooks();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
