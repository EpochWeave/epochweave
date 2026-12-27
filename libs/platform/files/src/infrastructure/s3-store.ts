import { AwsClient } from 'aws4fetch';
import { DomainError } from '@ew/shared/utils';
import type { ObjectStore } from '../application/object-store';

export interface S3Settings {
  /** The service's address, such as https://<account>.r2.cloudflarestorage.com. */
  readonly endpoint: string;
  readonly bucket: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

const TIMEOUT_MS = 30_000;
/** Tries of a call that failed for a passing reason; aws4fetch waits longer before each. */
const RETRIES = 3;

/** ObjectStore on any S3-compatible service, with path-style addresses. */
export class S3Store implements ObjectStore {
  private readonly client: AwsClient;
  private readonly base: string;

  constructor(private readonly settings: S3Settings) {
    this.client = new AwsClient({
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
      region: settings.region,
      service: 's3',
      retries: RETRIES,
    });
    this.base = `${settings.endpoint.replace(/\/$/, '')}/${settings.bucket}`;
  }

  async uploadLink(key: string, size: number, seconds: number): Promise<string> {
    const url = this.url(key, { 'X-Amz-Expires': String(seconds) });
    // The length is part of the signature, so storage refuses any other number of bytes.
    const headers = { 'content-length': String(size) };
    return (await this.client.sign(url, { method: 'PUT', headers, aws: { signQuery: true, allHeaders: true } })).url;
  }

  /** Signed from the start of the current window, so asking again soon gives the same link and browsers keep what they loaded. */
  async downloadLink(key: string, as: { type: string; name: string; show: boolean }, seconds: number): Promise<string> {
    const start = new Date(Math.floor(Date.now() / (seconds * 1000)) * seconds * 1000);
    const datetime = `${start.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
    const name = encodeURIComponent(as.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    const url = this.url(key, {
      'X-Amz-Expires': String(2 * seconds),
      'response-cache-control': `private, max-age=${String(seconds)}, immutable`,
      'response-content-type': as.type,
      'response-content-disposition': `${as.show ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
    });
    return (await this.client.sign(url, { method: 'GET', aws: { signQuery: true, datetime } })).url;
  }

  async size(key: string): Promise<number | undefined> {
    const r = await this.call(key, { method: 'HEAD' }, [404]);
    return r.status === 404 ? undefined : Number(r.headers.get('content-length'));
  }

  async read(key: string, start: number, length: number): Promise<Uint8Array | undefined> {
    const r = await this.call(key, { headers: { range: `bytes=${String(start)}-${String(start + length - 1)}` } }, [404]);
    return r.status === 404 ? undefined : new Uint8Array(await r.arrayBuffer());
  }

  async stream(key: string): Promise<ReadableStream<Uint8Array>> {
    // A long download may take longer than a call: only the answer's start is timed.
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const abort = new AbortController();
    const onTimeout = (): void => {
      abort.abort(signal.reason);
    };
    signal.addEventListener('abort', onTimeout);
    const r = await this.call(key, { signal: abort.signal });
    signal.removeEventListener('abort', onTimeout);
    if (!r.body) throw new DomainError('UPSTREAM_FAILED', 'File storage sent an empty answer');
    return r.body;
  }

  async write(key: string, bytes: Uint8Array, type: string): Promise<void> {
    await this.call(key, { method: 'PUT', body: Buffer.from(bytes), headers: { 'content-type': type } });
  }

  async copy(from: string, to: string): Promise<boolean> {
    const source = `/${this.settings.bucket}/${from}`;
    return (await this.call(to, { method: 'PUT', headers: { 'x-amz-copy-source': source } }, [404])).status !== 404;
  }

  async remove(prefix: string): Promise<void> {
    // What was listed is deleted before the next page is asked for, so each page starts at the front.
    for (;;) {
      const listed = await this.call('', { query: { 'list-type': '2', prefix, 'max-keys': '100' } });
      // Keys are ids and fixed words, so nothing in them is escaped.
      const keys = [...(await listed.text()).matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1] ?? '');
      if (keys.length === 0) return;
      await Promise.all(keys.map((key) => this.call(key, { method: 'DELETE' }, [404])));
    }
  }

  private url(key: string, query: Readonly<Record<string, string>> = {}): string {
    const url = new URL(key === '' ? this.base : `${this.base}/${key}`);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    return url.toString();
  }

  private async call(
    key: string,
    init: RequestInit & { readonly query?: Readonly<Record<string, string>> },
    accept: readonly number[] = [],
  ): Promise<Response> {
    const { query, ...request } = init;
    let r: Response;
    try {
      r = await this.client.fetch(this.url(key, query), { signal: AbortSignal.timeout(TIMEOUT_MS), ...request });
    } catch {
      throw new DomainError('UPSTREAM_FAILED', 'File storage cannot be reached; try again in a moment');
    }
    if (r.ok || accept.includes(r.status)) return r;
    await r.body?.cancel();
    throw new DomainError('UPSTREAM_FAILED', `File storage refused a request (${String(r.status)})`);
  }
}
