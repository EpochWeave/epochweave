import type { FastifyReply, FastifyRequest } from 'fastify';

export interface CookieOptions {
  readonly name: string;
  readonly secure: boolean;
  /** Sent only to API paths, never to the pages that load the app. */
  readonly path?: string;
}

export function readCookie(req: FastifyRequest, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key !== name) continue;
    try {
      return decodeURIComponent(rest.join('='));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function attributes(o: CookieOptions, lifetime: string): string {
  return [`Path=${o.path ?? '/v1'}`, 'HttpOnly', 'SameSite=Strict', lifetime, ...(o.secure ? ['Secure'] : [])].join('; ');
}

export function setSessionCookie(reply: FastifyReply, o: CookieOptions, token: string, expiresAt: string): void {
  void reply.header(
    'set-cookie',
    `${o.name}=${encodeURIComponent(token)}; ${attributes(o, `Expires=${new Date(expiresAt).toUTCString()}`)}`,
  );
}

export function clearSessionCookie(reply: FastifyReply, o: CookieOptions): void {
  void reply.header('set-cookie', `${o.name}=; ${attributes(o, 'Max-Age=0')}`);
}
