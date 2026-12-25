import type { FastifyRequest } from 'fastify';
import { readCookie, type CookieOptions } from '@ew/runtime/http';
import type { StaffActor } from '@ew/platform/staff';
import { DomainError } from '@ew/shared/utils';
import type { Platform } from '@ew/runtime/server';

/** The console's session cookie: HTTP-only, same-site strict, sent only to the API's paths. */
export const COOKIE = 'ew_staff';

export function consoleCookie(secure: boolean): CookieOptions {
  return { name: COOKIE, secure };
}

/** The signed-in staff member behind the request's cookie. */
export async function staffOf(p: Platform, req: FastifyRequest): Promise<StaffActor> {
  const token = readCookie(req, COOKIE);
  if (token === undefined) throw new DomainError('UNAUTHENTICATED', 'Sign in to the console');
  const s = await p.staff.authenticate(token);
  return { staff: s.staff, ip: req.ip };
}
