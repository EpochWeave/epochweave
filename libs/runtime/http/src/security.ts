import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Headers for an API that only ever answers JSON: nothing may frame it, sniff it, cache it or load
 * sub-resources from it. HSTS is sent only over HTTPS deployments, where `secure` is true.
 */
export function apiSecurityHeaders(secure: boolean): Record<string, string> {
  return {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    ...(secure ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
  };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.has(method);
}

/** A browser that sends an Origin header must be the app's own origin. Non-browser clients send none. */
export function fromOrigin(req: FastifyRequest, origin: string): boolean {
  const from = req.headers.origin;
  return from === undefined || from === origin;
}

export async function refuse(reply: FastifyReply, status: number, code: string, message: string): Promise<FastifyReply> {
  await reply.status(status).send({ code, message });
  return reply;
}

/** Request ids from a trusted proxy are kept when they look like ids; anything else is replaced. */
export function requestId(header: string | string[] | undefined, fallback: () => string): string {
  const value = Array.isArray(header) ? header[0] : header;
  return value !== undefined && /^[A-Za-z0-9._:-]{8,128}$/.test(value) ? value : fallback();
}

/** Log paths that may hold credentials or personal secrets; pino replaces them with "[Redacted]". */
export const REDACTED_LOG_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'newPassword',
  'currentPassword',
  'token',
  'secret',
  'confirmCode',
  'challenge',
  '*.password',
  '*.token',
  '*.secret',
  '*.apiKey',
  '*.clientSecret',
];

/** Whether an `Authorization: Bearer` header carries the expected secret, compared in constant time. */
export function bearerMatches(header: string | undefined, expected: string): boolean {
  const given = /^Bearer (.+)$/.exec(header ?? '')?.[1];
  if (given === undefined) return false;
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(given), digest(expected));
}
