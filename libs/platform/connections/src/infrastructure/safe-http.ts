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
  readonly maxResponseBytes: number;
  readonly maxRedirects?: number;
}

export interface SafeResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
  /** The final URL after redirects. */
  readonly url: string;
}

/** Resolve a host and keep only addresses outbound requests may reach; throws if none. */
export async function vetHost(host: string, opts: NetworkOptions): Promise<{ address: string; family: 4 | 6 }> {
  const bare = host.replace(/^\[|\]$/g, '');
  const candidates = isIP(bare)
    ? [{ address: bare, family: isIP(bare) as 4 | 6 }]
    : ((await dnsLookup(bare, { all: true, order: 'verbatim' })) as { address: string; family: 4 | 6 }[]);
  const allowed = opts.allowPrivateNetworks ? candidates : candidates.filter((a) => !isForbiddenAddress(a.address));
  const first = allowed[0];
  if (!first) throw new DomainError('FORBIDDEN', `Requests to ${host} are not allowed (it is a private or reserved address)`);
  return first;
}

/**
 * An outbound HTTP request that cannot be pointed at internal systems: only https (unless private
 * networks are allowed for development), the host is resolved and checked, the connection goes to
 * the checked address (no DNS rebinding), every redirect is checked again and drops credentials
 * when it leaves the host, time and response size are capped.
 */
export async function safeRequest(req: SafeRequest, opts: NetworkOptions = {}): Promise<SafeResponse> {
  const deadline = Date.now() + req.timeoutMs;
  let url = new URL(req.url);
  let method = req.method.toUpperCase();
  let body = req.body;
  let headers: Record<string, string> = { ...(req.headers ?? {}) };
  for (let hop = 0; ; hop++) {
    if (url.protocol !== 'https:' && !(opts.allowPrivateNetworks && url.protocol === 'http:'))
      throw new DomainError('FORBIDDEN', 'Only https URLs are allowed');
    if (url.username || url.password) throw new DomainError('VALIDATION_FAILED', 'Put credentials in the connection, not in the URL');
    const target = await vetHost(url.hostname, opts);
    const res = await once(url, method, headers, body, target, Math.max(1, deadline - Date.now()), req.maxResponseBytes);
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
        timeout: timeoutMs,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            r.destroy(new DomainError('UPSTREAM_FAILED', `The response is larger than ${maxBytes} bytes`));
            return;
          }
          chunks.push(c);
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
      r.destroy(new DomainError('UPSTREAM_FAILED', `No answer within ${timeoutMs} ms`));
    }, timeoutMs);
    r.on('close', () => {
      clearTimeout(timer);
    });
    r.on('timeout', () => {
      r.destroy(new DomainError('UPSTREAM_FAILED', `No answer within ${timeoutMs} ms`));
    });
    r.on('error', (e) => {
      reject(e instanceof DomainError ? e : new DomainError('UPSTREAM_FAILED', `The request failed: ${e.message}`));
    });
    if (body !== undefined) r.write(body);
    r.end();
  });
}
