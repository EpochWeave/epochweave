import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config';
import { apiSecurityHeaders, bearerMatches, fromOrigin, isSafeMethod, readCookie, refuse, requestId } from '@ew/runtime/http';
import { Metrics, poolMetrics } from '@ew/runtime/observability';
import type { Platform } from '@ew/runtime/server';
import { AppModule } from './app-module';
import { ErrorFilter } from './errors';
import { SESSION_COOKIE, wantsCookie } from './session-cookie';

/** A slow client gets this long to send its request before the connection is dropped. */
const REQUEST_TIMEOUT_MS = 30_000;
const BODY_LIMIT_BYTES = 2 * 1024 * 1024;

/** One answered request, for the access log. Never bodies, headers or query strings. */
export interface AccessEntry {
  readonly reqId: string;
  readonly method: string;
  readonly route: string;
  readonly status: number;
  readonly ms: number;
}

export interface AppOptions {
  readonly access?: (entry: AccessEntry) => void;
}

export async function createApp(
  platform: Platform,
  config: AppConfig,
  log: (e: unknown) => void,
  options: AppOptions = {},
): Promise<NestFastifyApplication> {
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
  observe(fastify, platform, config.METRICS_TOKEN, options.access);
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

  // Some services post forms to connector triggers; the raw text is kept to check their signatures.
  if (fastify.hasContentTypeParser('application/x-www-form-urlencoded'))
    fastify.removeContentTypeParser('application/x-www-form-urlencoded');
  fastify.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    (req as { rawBody?: string }).rawBody = text;
    done(null, Object.fromEntries(new URLSearchParams(text)));
  });

  await app.getHttpAdapter().getInstance().ready();
  return app;
}

/**
 * Request counts and latency by route template (never the raw path, which would hold ids), pool
 * gauges, and GET /metrics for Prometheus behind its bearer secret.
 */
function observe(
  fastify: FastifyInstance,
  platform: Platform,
  token: string | undefined,
  access: ((entry: AccessEntry) => void) | undefined,
): void {
  const metrics = new Metrics();
  const requests = metrics.counter('ew_http_requests_total', 'Requests answered, by method, route and status');
  const latency = metrics.histogram('ew_http_request_duration_seconds', 'Time to answer a request, by method and route');
  poolMetrics(metrics, { owner: platform.db.owner, app: platform.db.app });
  fastify.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions.url ?? 'unmatched';
    const seconds = reply.elapsedTime / 1000;
    requests.inc({ method: req.method, route, status: String(reply.statusCode) });
    latency.observe(seconds, { method: req.method, route });
    access?.({ reqId: req.id, method: req.method, route, status: reply.statusCode, ms: Math.round(reply.elapsedTime) });
  });
  fastify.get('/metrics', async (req, reply) => {
    if (token === undefined) return refuse(reply, 404, 'NOT_FOUND', 'Not found');
    if (!bearerMatches(req.headers.authorization, token)) return refuse(reply, 401, 'UNAUTHENTICATED', 'Metrics need their bearer secret');
    return reply.header('content-type', 'text/plain; version=0.0.4').send(metrics.render());
  });
}
