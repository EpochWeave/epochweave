import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Session } from '@ew/platform/identity';
import { clearSessionCookie, setSessionCookie, type CookieOptions } from '@ew/runtime/http';

/**
 * The web app keeps its session in an HTTP-only cookie so page scripts never see the token
 * (ADR 0032). It opts in with this header on every request; a cross-site page cannot send a custom
 * header without a CORS preflight, which this API never grants. API clients and agents keep using
 * `Authorization: Bearer`.
 */
export const SESSION_MODE_HEADER = 'x-ew-session';
export const SESSION_COOKIE = 'ew_session';

export function sessionCookie(secure: boolean): CookieOptions {
  return { name: SESSION_COOKIE, secure };
}

export function wantsCookie(req: FastifyRequest): boolean {
  return req.headers[SESSION_MODE_HEADER] === 'cookie';
}

/** The answer to a finished sign-in: the token goes in the cookie for the web app, in the body otherwise. */
export function deliverSession(
  req: FastifyRequest,
  reply: FastifyReply,
  secure: boolean,
  r: { session: Session; token: string },
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const body = { expiresAt: r.session.expiresAt, user: r.session.user, ...extra };
  if (!wantsCookie(req)) return { token: r.token, ...body };
  setSessionCookie(reply, sessionCookie(secure), r.token, r.session.expiresAt);
  return body;
}

export function forgetSession(reply: FastifyReply, secure: boolean): void {
  clearSessionCookie(reply, sessionCookie(secure));
}
