import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { allowList, allowed, apiSecurityHeaders, fromOrigin, isSafeMethod, refuse } from '@ew/runtime/http';
import type { Platform } from '@ew/runtime/server';
import type { AppConfig } from '../config';
import { AppModule } from './app-module';
import { ErrorFilter } from './errors';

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
  const ips = allowList(config.ADMIN_ALLOWED_IPS, 'ADMIN_ALLOWED_IPS');
  const origin = new URL(config.ADMIN_WEB_URL).origin;
  fastify.addHook('onRequest', async (req, reply) => {
    void reply.headers(apiSecurityHeaders(config.COOKIE_SECURE !== 'false'));
    if (!allowed(ips, req.ip)) return refuse(reply, 403, 'FORBIDDEN', 'The console is not reachable from this address');
    if (!isSafeMethod(req.method) && (req.headers['x-ew-staff'] !== '1' || !fromOrigin(req, origin)))
      return refuse(reply, 403, 'FORBIDDEN', 'Changes come only from the console itself');
    return undefined;
  });
  await app.init();
  await fastify.ready();
  return app;
}
