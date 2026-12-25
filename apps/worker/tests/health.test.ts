import { afterEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { Metrics } from '@ew/runtime/observability';
import { healthServer, WorkerHealth } from '../src/health';

let server: Server | undefined;
afterEach(() => {
  server?.close();
});

describe('worker health', () => {
  it('is ready only while the relay keeps finishing rounds', () => {
    let now = 1_000_000;
    const h = new WorkerHealth(new Metrics(), () => now);
    expect(h.ready('relay', 60_000)).toBe(false);
    h.ok('relay');
    expect(h.ready('relay', 60_000)).toBe(true);
    now += 61_000;
    expect(h.ready('relay', 60_000)).toBe(false);
    h.failed('relay');
    expect(h.metrics.render()).toContain('ew_worker_task_errors_total{task="relay"} 1');
  });

  it('serves liveness, readiness and metrics behind their secret', async () => {
    const metrics = new Metrics();
    let ready = false;
    server = healthServer({ port: 0, host: '127.0.0.1', metricsToken: 'worker-metrics-secret-012345', ready: () => ready, metrics });
    await new Promise((r) => server?.once('listening', r));
    const port = (server.address() as { port: number }).port;
    const get = (path: string, auth?: string) =>
      fetch(`http://127.0.0.1:${String(port)}${path}`, auth ? { headers: { authorization: auth } } : {});
    expect((await get('/health/live')).status).toBe(200);
    expect((await get('/health/ready')).status).toBe(503);
    ready = true;
    expect((await get('/health/ready')).status).toBe(200);
    expect((await get('/metrics')).status).toBe(401);
    expect((await get('/metrics', 'Bearer worker-metrics-secret-012345')).status).toBe(200);
  });
});
