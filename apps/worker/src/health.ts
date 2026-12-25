import { createServer, type Server } from 'node:http';
import { bearerMatches } from '@ew/runtime/http';
import type { Counter, Gauge, Metrics } from '@ew/runtime/observability';

/** How the worker's loops are doing: when each last finished cleanly, and how often each failed. */
export class WorkerHealth {
  private readonly lastOk = new Map<string, number>();
  private readonly errors: Counter;
  private readonly lastOkGauge: Gauge;

  constructor(
    readonly metrics: Metrics,
    private readonly now: () => number = Date.now,
  ) {
    this.errors = metrics.counter('ew_worker_task_errors_total', 'Failed runs of a worker task, by task');
    this.lastOkGauge = metrics.gauge('ew_worker_task_last_ok_seconds', 'When a worker task last finished cleanly (Unix time), by task');
  }

  ok(task: string): void {
    const at = this.now();
    this.lastOk.set(task, at);
    this.lastOkGauge.set(at / 1000, { task });
  }

  failed(task: string): void {
    this.errors.inc({ task });
  }

  /** Ready once the relay has finished a round recently; a stuck relay means events stop flowing. */
  ready(task: string, withinMs: number): boolean {
    const at = this.lastOk.get(task);
    return at !== undefined && this.now() - at <= withinMs;
  }
}

export interface HealthServerOptions {
  readonly port: number;
  readonly host: string;
  readonly metricsToken?: string;
  readonly ready: () => boolean;
  readonly metrics: Metrics;
}

interface Answer {
  readonly status: number;
  readonly body: string;
  readonly type?: string;
}

function answer(o: HealthServerOptions, method: string | undefined, url: string | undefined, auth: string | undefined): Answer {
  if (method !== 'GET') return { status: 405, body: '{"code":"BAD_REQUEST"}' };
  const path = (url ?? '/').split('?')[0];
  if (path === '/health/live') return { status: 200, body: '{"status":"ok"}' };
  if (path === '/health/ready') return o.ready() ? { status: 200, body: '{"status":"ok"}' } : { status: 503, body: '{"status":"waiting"}' };
  if (path === '/metrics' && o.metricsToken !== undefined) {
    if (!bearerMatches(auth, o.metricsToken)) return { status: 401, body: '{"code":"UNAUTHENTICATED"}' };
    return { status: 200, body: o.metrics.render(), type: 'text/plain; version=0.0.4' };
  }
  return { status: 404, body: '{"code":"NOT_FOUND"}' };
}

/** /health/live, /health/ready and /metrics (behind its bearer secret) for the orchestrator and Prometheus. */
export function healthServer(o: HealthServerOptions): Server {
  return createServer((req, res) => {
    const a = answer(o, req.method, req.url, req.headers.authorization);
    res.writeHead(a.status, {
      'content-type': a.type ?? 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(a.body);
  }).listen(o.port, o.host);
}
