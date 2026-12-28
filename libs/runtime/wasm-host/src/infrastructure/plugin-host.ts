import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import createPlugin, { type CallContext, type Plugin } from '@extism/extism';
import { DomainError } from '@ew/shared/utils';
import { capMemory, inspectWasm, pluginProblems } from '../domain/wasm-binary';

/** Who a plugin call serves; host functions act within this scope only. */
export interface CallScope {
  readonly tenantId: string;
  /** The person or agent whose action led to the call. */
  readonly actor: unknown;
  readonly module: string;
  readonly extension: string;
  /** Objects the extension declared it reads. */
  readonly reads: readonly string[];
  /** Whether it declared it calls the workspace's web API connections. */
  readonly network?: boolean;
}

/** The platform as plugins see it. Each function gets the call's scope. */
export interface HostServices {
  log(scope: CallScope, level: string, message: string): void;
  evaluateModel(scope: CallScope, request: { model: string; input: unknown }): Promise<unknown>;
  readRecords(scope: CallScope, request: { object: string; filter?: unknown; limit?: number }): Promise<unknown>;
  /** Call a web API connection of the workspace (only for extensions that declared network). */
  http(
    scope: CallScope,
    request: { connection: string; method: string; path: string; query?: unknown; headers?: unknown; body?: unknown },
  ): Promise<unknown>;
}

export interface PluginSource {
  /** Instances are cached by this key; include the workspace so no state crosses workspaces. */
  readonly cacheKey: string;
  readonly sha256: string;
  readonly memoryMb: number;
  readonly timeoutMs: number;
  bytes(): Promise<Uint8Array>;
}

/** Host functions a plugin may import from "extism:host/user". */
export const HOST_FUNCTIONS = ['ew_log', 'ew_model', 'ew_records', 'ew_http'] as const;

const MAX_OUTPUT = 1_000_000;
const MAX_LOG_LINES = 50;

interface Loaded {
  readonly plugin: Plugin;
  readonly exports: ReadonlySet<string>;
  /** Calls run one at a time per instance. */
  queue: Promise<unknown>;
}

interface CallState {
  readonly scope: CallScope;
  logs: number;
  readonly inCallerContext: ReturnType<typeof AsyncLocalStorage.snapshot>;
}

/**
 * Runs extension plugins (Extism) in worker threads: no WASI, no files, no network, memory capped
 * in the module itself, calls stopped at their deadline. Plugins reach the platform only through
 * the host functions, which act within the scope of each call.
 */
export class PluginHost {
  private readonly loaded = new Map<string, Promise<Loaded>>();

  constructor(
    private readonly host: HostServices,
    private readonly maxInstances = 64,
  ) {}

  async call(source: PluginSource, fn: string, input: unknown, scope: CallScope): Promise<unknown> {
    const p = await this.load(source);
    if (!p.exports.has(fn)) throw new DomainError('EXTENSION_FAILED', `${scope.module}: the plugin has no function "${fn}"`);
    const run = p.queue.then(() => this.invoke(p.plugin, source, fn, input, scope));
    p.queue = run.catch(() => undefined);
    return run;
  }

  private async invoke(plugin: Plugin, source: PluginSource, fn: string, input: unknown, scope: CallScope): Promise<unknown> {
    // The plugin runs in a worker, so its calls back would lose the transaction the caller is in.
    const state: CallState = { scope, logs: 0, inCallerContext: AsyncLocalStorage.snapshot() };
    let out;
    try {
      out = await plugin.call(fn, JSON.stringify(input ?? null), state);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/timeout/i.test(message))
        throw new DomainError('EXTENSION_FAILED', `${scope.module}.${scope.extension} ran longer than ${source.timeoutMs} ms`);
      throw new DomainError('EXTENSION_FAILED', `${scope.module}.${scope.extension} failed: ${message.slice(0, 2000)}`);
    }
    const bytes = out?.bytes() ?? new Uint8Array();
    if (bytes.length > MAX_OUTPUT)
      throw new DomainError('EXTENSION_FAILED', `${scope.module}.${scope.extension} returned more than ${MAX_OUTPUT} bytes`);
    if (bytes.length === 0) return null;
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      throw new DomainError('EXTENSION_FAILED', `${scope.module}.${scope.extension} did not return JSON`);
    }
  }

  private load(source: PluginSource): Promise<Loaded> {
    const hit = this.loaded.get(source.cacheKey);
    if (hit) {
      // Most recently used goes last.
      this.loaded.delete(source.cacheKey);
      this.loaded.set(source.cacheKey, hit);
      return hit;
    }
    const p = this.create(source);
    p.catch(() => this.loaded.delete(source.cacheKey));
    this.loaded.set(source.cacheKey, p);
    while (this.loaded.size > this.maxInstances) {
      const [oldest] = this.loaded.keys();
      if (oldest === undefined) break;
      const victim = this.loaded.get(oldest);
      this.loaded.delete(oldest);
      void victim?.then((l) => l.plugin.close()).catch(() => undefined);
    }
    return p;
  }

  private async create(source: PluginSource): Promise<Loaded> {
    const raw = await source.bytes();
    const digest = createHash('sha256').update(raw).digest('hex');
    if (digest !== source.sha256) throw new DomainError('EXTENSION_FAILED', 'The plugin file does not match its published checksum');
    const maxPages = source.memoryMb * 16; // 64 KiB pages
    let info;
    try {
      info = inspectWasm(raw);
    } catch (e) {
      throw new DomainError(
        'EXTENSION_FAILED',
        `The plugin is not a valid WebAssembly module: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const problems = pluginProblems(info, { maxPages, hostFunctions: HOST_FUNCTIONS });
    if (problems.length > 0) throw new DomainError('EXTENSION_FAILED', `The plugin cannot run here: it ${problems.join('; it ')}`);
    const wasm = capMemory(raw, maxPages);
    const host = this.host;
    const scopeOf = (cx: CallContext): CallState => cx.hostContext<CallState>();
    const reply = async (
      cx: CallContext,
      off: bigint,
      f: (scope: CallScope, request: Record<string, unknown>) => Promise<unknown>,
    ): Promise<bigint> => {
      let body: string;
      try {
        const request = JSON.parse(cx.read(off)?.text() ?? 'null') as Record<string, unknown>;
        const { scope, inCallerContext } = scopeOf(cx);
        body = JSON.stringify({ ok: (await inCallerContext(() => f(scope, request ?? {}))) ?? null });
      } catch (e) {
        body = JSON.stringify({ error: e instanceof Error ? e.message : String(e) });
      }
      return cx.store(body);
    };
    // Extism uses the call deadline as the start deadline too, so a busy machine can fail to start a
    // worker within a short deadline. Starting is retried on that one error; the call deadline stays.
    const start = async (attempt: number): Promise<Awaited<ReturnType<typeof createPlugin>>> => {
      try {
        return await create();
      } catch (e) {
        if (attempt < 3 && e instanceof Error && e.message.includes('waiting for plugin to instantiate')) return start(attempt + 1);
        throw e;
      }
    };
    const create = (): ReturnType<typeof createPlugin> =>
      createPlugin(
        { wasm: [{ data: wasm }] },
        {
          useWasi: false,
          runInWorker: true,
          timeoutMs: source.timeoutMs,
          allowedHosts: [],
          allowedPaths: {},
          memory: { maxPages, maxVarBytes: 1_000_000, maxHttpResponseBytes: 0 },
          logger: {
            trace: () => undefined,
            debug: () => undefined,
            info: () => undefined,
            warn: () => undefined,
            error: () => undefined,
          } as unknown as Console,
          functions: {
            'extism:host/user': {
              ew_log: (cx: CallContext, off: bigint): void => {
                const st = scopeOf(cx);
                if (++st.logs > MAX_LOG_LINES) return;
                try {
                  const { level, message } = JSON.parse(cx.read(off)?.text() ?? '{}') as { level?: unknown; message?: unknown };
                  host.log(
                    st.scope,
                    typeof level === 'string' ? level.slice(0, 10) : 'info',
                    (typeof message === 'string' ? message : JSON.stringify(message ?? '')).slice(0, 2000),
                  );
                } catch {
                  // a malformed log line is dropped
                }
              },
              ew_model: (cx: CallContext, off: bigint) =>
                reply(cx, off, (scope, r) => {
                  if (typeof r['model'] !== 'string') throw new Error('give "model": a model component id');
                  return host.evaluateModel(scope, { model: r['model'], input: r['input'] });
                }),
              ew_http: (cx: CallContext, off: bigint) =>
                reply(cx, off, (scope, r) => {
                  if (!scope.network) throw new Error('this extension did not declare network access');
                  if (typeof r['connection'] !== 'string' || typeof r['path'] !== 'string') throw new Error('give "connection" and "path"');
                  return host.http(scope, {
                    connection: r['connection'],
                    method: typeof r['method'] === 'string' ? r['method'] : 'GET',
                    path: r['path'],
                    ...(r['query'] !== undefined ? { query: r['query'] } : {}),
                    ...(r['headers'] !== undefined ? { headers: r['headers'] } : {}),
                    ...(r['body'] !== undefined ? { body: r['body'] } : {}),
                  });
                }),
              ew_records: (cx: CallContext, off: bigint) =>
                reply(cx, off, (scope, r) => {
                  const object = r['object'];
                  if (typeof object !== 'string' || !scope.reads.includes(object))
                    throw new Error(`this extension may not read ${JSON.stringify(object)}`);
                  return host.readRecords(scope, {
                    object,
                    filter: r['filter'],
                    ...(typeof r['limit'] === 'number' ? { limit: Math.min(r['limit'], 50) } : { limit: 50 }),
                  });
                }),
            },
          },
        },
      );
    const plugin = await start(1);
    return { plugin, exports: new Set(info.exports.filter((e) => e.kind === 'function').map((e) => e.name)), queue: Promise.resolve() };
  }

  async close(): Promise<void> {
    const all = [...this.loaded.values()];
    this.loaded.clear();
    await Promise.all(all.map((p) => p.then((l) => l.plugin.close()).catch(() => undefined)));
  }
}
