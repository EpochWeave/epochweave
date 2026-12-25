import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AppConfig } from '../config';
import { apiSecurityHeaders, fromOrigin, isSafeMethod, readCookie, refuse, requestId } from '@ew/runtime/http';
import type { Platform } from '@ew/runtime/server';
import { AppModule } from './app-module';
import { ErrorFilter } from './errors';
import { SESSION_COOKIE, wantsCookie } from './session-cookie';

/** A slow client gets this long to send its request before the connection is dropped. */
const REQUEST_TIMEOUT_MS = 30_000;
const BODY_LIMIT_BYTES = 2 * 1024 * 1024;

export async function createApp(platform: Platform, config: AppConfig, log: (e: unknown) => void): Promise<NestFastifyApplication> {
  // Nest's own console logger stays off; the API logs through pino.
  Logger.overrideLogger(false);
  const adapter = new FastifyAdapter({
    bodyLimit: BODY_LIMIT_BYTES,
    trustProxy: true,
    requestTimeout: REQUEST_TIMEOUT_MS,
    genReqId: (req: { headers: Record<string, string | string[] | undefined> }) => requestId(req.headers['x-request-id'], randomUUID),
  });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.with(platform, config, log), adapter);
  app.useGlobalFilters(new ErrorFilter(log));
  app.enableShutdownHooks();
  await app.init();
  // Keep the raw JSON text: webhook signatures are computed over the exact bytes sent. Nest has
  // registered its JSON parser by now; replace it before Fastify starts.
  const fastify = adapter.getInstance();
  const secure = config.COOKIE_SECURE !== 'false';
  const webOrigin = new URL(config.WEB_URL).origin;
  fastify.addHook('onRequest', async (req, reply) => {
    void reply.headers({ ...apiSecurityHeaders(secure), 'x-request-id': req.id });
    if (req.headers.authorization !== undefined || !wantsCookie(req)) return undefined;
    const token = readCookie(req, SESSION_COOKIE);
    if (token === undefined) return undefined;
    if (!isSafeMethod(req.method) && !fromOrigin(req, webOrigin))
      return refuse(reply, 403, 'FORBIDDEN', 'Changes with a session cookie come only from the web app');
    // Every route reads the Authorization header, so the cookie session is presented the same way.
    req.headers.authorization = `Bearer ${token}`;
    return undefined;
  });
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
