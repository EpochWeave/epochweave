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
  config: Pick<ApiConfig, 'AUTH_RATE_LIMIT' | 'WEB_URL'>,
  log: (e: unknown) => void,
): Promise<NestFastifyApplication> {
  // Nest's own console logger stays off; the API logs through pino.
  Logger.overrideLogger(false);
  const adapter = new FastifyAdapter({ bodyLimit: 2 * 1024 * 1024, trustProxy: true });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.with(platform, config), adapter);
  app.useGlobalFilters(new ErrorFilter(log));
  app.enableShutdownHooks();
  await app.init();
  // Keep the raw JSON text: webhook signatures are computed over the exact bytes sent. Nest has
  // registered its JSON parser by now; replace it before Fastify starts.
  const fastify = adapter.getInstance();
  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    (req as { rawBody?: string }).rawBody = text;
    try {
      done(null, text === '' ? undefined : (JSON.parse(text) as unknown));
    } catch {
      done(Object.assign(new Error('The body is not valid JSON'), { statusCode: 400 }), undefined);
    }
  });

  await app.getHttpAdapter().getInstance().ready();
  return app;
}
