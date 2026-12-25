import { BlockList, isIP } from 'node:net';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { StaffActor } from '@ew/platform/staff';
import { DomainError } from '@ew/shared/utils';
import type { Platform } from '@ew/runtime/server';

/** The console's session cookie: HTTP-only, same-site strict, sent only to the API's paths. */
export const COOKIE = 'ew_staff';

export function readCookie(req: FastifyRequest, name = COOKIE): string | undefined {
  const header = req.headers.cookie ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

export function setSession(reply: FastifyReply, token: string, expiresAt: string, secure: boolean): void {
  const attrs = ['Path=/v1', 'HttpOnly', 'SameSite=Strict', `Expires=${new Date(expiresAt).toUTCString()}`, ...(secure ? ['Secure'] : [])];
  void reply.header('set-cookie', `${COOKIE}=${encodeURIComponent(token)}; ${attrs.join('; ')}`);
}

export function clearSession(reply: FastifyReply, secure: boolean): void {
  const attrs = ['Path=/v1', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0', ...(secure ? ['Secure'] : [])];
  void reply.header('set-cookie', `${COOKIE}=; ${attrs.join('; ')}`);
}

/** An allowlist of addresses and ranges ("10.0.0.0/8,203.0.113.7"); null allows every address. */
export function allowList(spec: string | undefined): BlockList | null {
  if (spec === undefined || spec.trim() === '') return null;
  const list = new BlockList();
  for (const raw of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [addr = '', bits] = raw.split('/');
    const family = isIP(addr) === 6 ? 'ipv6' : 'ipv4';
    if (isIP(addr) === 0) throw new Error(`ADMIN_ALLOWED_IPS: "${raw}" is not an address or range`);
    if (bits === undefined) list.addAddress(addr, family);
    else list.addSubnet(addr, Number(bits), family);
  }
  return list;
}

export function allowed(list: BlockList | null, ip: string): boolean {
  if (list === null) return true;
  const plain = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return list.check(plain, isIP(plain) === 6 ? 'ipv6' : 'ipv4');
}

/** The signed-in staff member behind the request's cookie. */
export async function staffOf(p: Platform, req: FastifyRequest): Promise<StaffActor> {
  const token = readCookie(req);
  if (token === undefined) throw new DomainError('UNAUTHENTICATED', 'Sign in to the console');
  const s = await p.staff.authenticate(token);
  return { staff: s.staff, ip: req.ip };
}
