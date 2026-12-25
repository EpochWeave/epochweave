import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Platform } from '@ew/runtime/server';
import type { AppConfig } from '../config';
import { AppModule } from './app-module';
import { ErrorFilter } from './errors';
import { allowed, allowList } from './session';

/**
 * The console's API (ADR 0031). Every answer is uncacheable and unframeable; every call that changes
 * something must come from the console's own origin with the X-EW-Staff header, which a cross-site
 * form cannot send.
 */
export async function createApp(platform: Platform, config: AppConfig, log: (e: unknown) => void): Promise<NestFastifyApplication> {
  Logger.overrideLogger(false);
  const adapter = new FastifyAdapter({ bodyLimit: 256 * 1024, trustProxy: true });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.with(platform, config), adapter);
  app.useGlobalFilters(new ErrorFilter(log));
  app.enableShutdownHooks();
  const fastify = adapter.getInstance();
  const ips = allowList(config.ADMIN_ALLOWED_IPS);
  const origin = new URL(config.ADMIN_WEB_URL).origin;
  fastify.addHook('onRequest', async (req, reply) => {
    void reply.headers({
      'cache-control': 'no-store',
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    });
    if (!allowed(ips, req.ip)) {
      await reply.status(403).send({ code: 'FORBIDDEN', message: 'The console is not reachable from this address' });
      return reply;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const from = req.headers.origin;
      if (req.headers['x-ew-staff'] !== '1' || (from !== undefined && from !== origin)) {
        await reply.status(403).send({ code: 'FORBIDDEN', message: 'Changes come only from the console itself' });
        return reply;
      }
    }
    return undefined;
  });
  await app.init();
  await fastify.ready();
  return app;
}
