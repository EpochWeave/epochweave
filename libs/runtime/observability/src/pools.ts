import type { Pool } from 'pg';
import type { Metrics } from './metrics';

/** Open, idle and waiting connections of each database pool, read at scrape time. */
export function poolMetrics(metrics: Metrics, pools: Readonly<Record<string, Pool>>): void {
  const of = (pick: (p: Pool) => number) => () => Object.entries(pools).map(([pool, p]) => ({ labels: { pool }, value: pick(p) }));
  metrics.gauge(
    'ew_db_connections',
    'Open database connections per pool',
    of((p) => p.totalCount),
  );
  metrics.gauge(
    'ew_db_connections_idle',
    'Idle database connections per pool',
    of((p) => p.idleCount),
  );
  metrics.gauge(
    'ew_db_clients_waiting',
    'Requests waiting for a database connection per pool',
    of((p) => p.waitingCount),
  );
}
