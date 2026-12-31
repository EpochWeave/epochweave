import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { DomainError } from '@ew/shared/utils';
import { isForbiddenAddress } from '../domain/network-policy';

export interface NetworkOptions {
  /** Development and tests only: allow private addresses and plain http. Never in production. */
  readonly allowPrivateNetworks?: boolean;
}

export interface SafeRequest {
  readonly url: string;
  readonly method: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
  readonly timeoutMs: number;
  /** With `onText`: an answer that keeps arriving may take this long, and `timeoutMs` limits how long it is silent. */
  readonly longestMs?: number;
  readonly maxResponseBytes: number;
  readonly maxRedirects?: number;
  /** Hears the text of a successful answer as it arrives; the whole of it still comes back. */
  readonly onText?: (piece: string) => void;
}

export interface SafeResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
  /** The final URL after redirects. */
  readonly url: string;
}

/** Resolve a host and keep only the addresses outbound requests may reach, in DNS order; throws if none. */
export async function vetAddresses(host: string, opts: NetworkOptions): Promise<{ address: string; family: 4 | 6 }[]> {
  const bare = host.replace(/^\[|\]$/g, '');
  const candidates = isIP(bare)
    ? [{ address: bare, family: isIP(bare) as 4 | 6 }]
    : ((await dnsLookup(bare, { all: true, order: 'verbatim' })) as { address: string; family: 4 | 6 }[]);
  const allowed = opts.allowPrivateNetworks ? candidates : candidates.filter((a) => !isForbiddenAddress(a.address));
  if (allowed.length === 0) throw new DomainError('FORBIDDEN', `Requests to ${host} are not allowed (it is a private or reserved address)`);
  return allowed;
}

/** The first address a host may be reached at (see vetAddresses). */
export async function vetHost(host: string, opts: NetworkOptions): Promise<{ address: string; family: 4 | 6 }> {
  const [first] = await vetAddresses(host, opts);
  if (!first) throw new DomainError('FORBIDDEN', `Requests to ${host} are not allowed`);
  return first;
}

/** Errors after which the next vetted address is worth trying (nothing was sent yet). */
const UNREACHABLE = /ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|EADDRNOTAVAIL/;

/**
 * An outbound HTTP request that cannot be pointed at internal systems: only https (unless private
 * networks are allowed for development), the host is resolved and checked, the connection goes to
 * the checked address (no DNS rebinding), every redirect is checked again and drops credentials
 * when it leaves the host, time and response size are capped.
 */
export async function safeRequest(req: SafeRequest, opts: NetworkOptions = {}): Promise<SafeResponse> {
  const longestMs = req.onText === undefined ? undefined : req.longestMs;
  const deadline = Date.now() + (longestMs ?? req.timeoutMs);
  let url = new URL(req.url);
  let method = req.method.toUpperCase();
  let body = req.body;
  let headers: Record<string, string> = { ...(req.headers ?? {}) };
  for (let hop = 0; ; hop++) {
    if (url.protocol !== 'https:' && !(opts.allowPrivateNetworks && url.protocol === 'http:'))
      throw new DomainError('FORBIDDEN', 'Only https URLs are allowed');
    if (url.username || url.password) throw new DomainError('VALIDATION_FAILED', 'Put credentials in the connection, not in the URL');
    // Try each vetted address in turn when it cannot be reached (e.g. a broken IPv6 route).
    const targets = await vetAddresses(url.hostname, opts);
    let res: Omit<SafeResponse, 'url'> | undefined;
    for (const [i, target] of targets.entries()) {
      try {
        res = await once(
          url,
          method,
          headers,
          body,
          target,
          Math.max(1, deadline - Date.now()),
          req.maxResponseBytes,
          longestMs ?? req.timeoutMs,
          req.onText,
          longestMs === undefined ? undefined : req.timeoutMs,
        );
        break;
      } catch (e) {
        if (i === targets.length - 1 || !(e instanceof DomainError) || !UNREACHABLE.test(e.message)) throw e;
      }
    }
    if (!res) throw new DomainError('UPSTREAM_FAILED', `${url.hostname} could not be reached`);
    const location = res.headers['location'];
    if (res.status >= 300 && res.status < 400 && location !== undefined) {
      if (hop >= (req.maxRedirects ?? 3)) throw new DomainError('UPSTREAM_FAILED', 'Too many redirects');
      const next = new URL(location, url);
      if (next.host !== url.host) {
        // Credentials never follow a redirect to another host.
        headers = Object.fromEntries(
          Object.entries(headers).filter(([k]) => !['authorization', 'cookie', 'x-api-key'].includes(k.toLowerCase())),
        );
      }
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      url = next;
      continue;
    }
    return { ...res, url: url.toString() };
  }
}

function once(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | undefined,
  target: { address: string; family: 4 | 6 },
  timeoutMs: number,
  maxBytes: number,
  /** The request's whole time limit, for the message (timeoutMs is what is left of it). */
  limitMs: number,
  onText?: (piece: string) => void,
  /** How long an answer may be silent, when that is less than its whole time. */
  silentMs?: number,
): Promise<Omit<SafeResponse, 'url'>> {
  // Pin the vetted address: the socket connects there whatever DNS says now.
  const lookup: LookupFunction = (_host, options, cb) => {
    if (typeof options === 'object' && options.all) cb(null, [{ address: target.address, family: target.family }]);
    else cb(null, target.address, target.family);
  };
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const r = lib.request(
      url,
      {
        method,
        headers: { ...headers, ...(body !== undefined ? { 'content-length': String(Buffer.byteLength(body)) } : {}) },
        lookup,
        timeout: Math.min(timeoutMs, silentMs ?? timeoutMs),
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        const heard = res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 300 ? onText : undefined;
        const text = new TextDecoder();
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            r.destroy(new DomainError('UPSTREAM_FAILED', `The response is larger than ${maxBytes} bytes`));
            return;
          }
          chunks.push(c);
          heard?.(text.decode(c, { stream: true }));
        });
        res.on('end', () => {
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) out[k] = Array.isArray(v) ? v.join(', ') : v;
          resolve({ status: res.statusCode ?? 0, headers: out, body: Buffer.concat(chunks) });
        });
        res.on('error', reject);
      },
    );
    const timer = setTimeout(() => {
      r.destroy(new DomainError('UPSTREAM_FAILED', `No answer within ${limitMs} ms`));
    }, timeoutMs);
    r.on('close', () => {
      clearTimeout(timer);
    });
    r.on('timeout', () => {
      r.destroy(new DomainError('UPSTREAM_FAILED', `No answer within ${silentMs ?? limitMs} ms`));
    });
    r.on('error', (e) => {
      reject(e instanceof DomainError ? e : new DomainError('UPSTREAM_FAILED', `The request failed: ${e.message}`));
    });
    if (body !== undefined) r.write(body);
    r.end();
  });
}
