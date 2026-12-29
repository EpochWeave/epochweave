import { sql, type RawBuilder } from 'kysely';
import type { TenantDatabase } from '@ew/platform/tenancy';

/** The platform's vital signs for the console's health page (ADR 0034). Counts only, no customer data. */
export interface PlatformHealth {
  readonly checkedAt: string;
  readonly database: {
    readonly ok: boolean;
    readonly migrations: number;
    readonly latestMigration: string | null;
    readonly sizeBytes: number;
    readonly latencyMs: number;
  };
  readonly events: { readonly waiting: number; readonly oldestSeconds: number; readonly retrying: number; readonly dead: number };
  readonly workflows: { readonly failed24h: number; readonly running: number; readonly waiting: number };
  readonly permissions: { readonly queued: number };
  readonly workspaces: { readonly total: number; readonly suspended: number; readonly closing: number; readonly deleted: number };
  readonly rates: { readonly newestDay: string | null };
}

export async function platformHealth(db: TenantDatabase, now: Date): Promise<PlatformHealth> {
  const started = Date.now();
  // Counts and sizes in one round trip each; aggregate SQL reads best written out.
  const one = async <T>(query: RawBuilder<T>): Promise<T> => (await query.execute(db.systemDb)).rows[0] as T;
  const ping = await one(
    sql<{ size: string; latest: string | null; applied: string }>`SELECT pg_database_size(current_database())::text AS size,
            (SELECT id FROM public.ew_schema_migrations ORDER BY applied_at DESC, id DESC LIMIT 1) AS latest,
            (SELECT count(*) FROM public.ew_schema_migrations) AS applied`,
  );
  const latencyMs = Date.now() - started;
  const day = new Date(now.getTime() - 86_400_000);
  const [events, workflows, permissions, workspaces, rates] = await Promise.all([
    one(
      sql<{
        waiting: string;
        oldest: number | null;
        retrying: string;
        dead: string;
      }>`SELECT (SELECT count(*) FROM ew.outbox WHERE published_at IS NULL) AS waiting,
              (SELECT extract(epoch FROM ${now}::timestamptz - min(occurred_at))::float8 FROM ew.outbox WHERE published_at IS NULL) AS oldest,
              (SELECT count(*) FROM ew.event_failures WHERE NOT dead) AS retrying,
              (SELECT count(*) FROM ew.event_failures WHERE dead) AS dead`,
    ),
    one(
      sql<{
        failed: string;
        running: string;
        waiting: string;
      }>`SELECT count(*) FILTER (WHERE status = 'failed' AND updated_at > ${day}) AS failed,
              count(*) FILTER (WHERE status = 'running') AS running,
              count(*) FILTER (WHERE status = 'waiting') AS waiting
       FROM ew.workflow_runs`,
    ),
    one(sql<{ queued: string }>`SELECT count(*) AS queued FROM ew.authz_changes WHERE applied_at IS NULL`),
    one(
      sql<{ total: string; suspended: string; closing: string; deleted: string }>`SELECT count(*) FILTER (WHERE purged_at IS NULL) AS total,
              count(*) FILTER (WHERE suspended_at IS NOT NULL AND purged_at IS NULL) AS suspended,
              count(*) FILTER (WHERE deletion_due_at IS NOT NULL AND purged_at IS NULL) AS closing,
              count(*) FILTER (WHERE purged_at IS NOT NULL) AS deleted
       FROM ew.tenants`,
    ),
    one(sql<{ newest: string | null }>`SELECT max(day)::text AS newest FROM ew.exchange_rates`),
  ]);
  return {
    checkedAt: now.toISOString(),
    database: { ok: true, migrations: Number(ping.applied), latestMigration: ping.latest, sizeBytes: Number(ping.size), latencyMs },
    events: {
      waiting: Number(events.waiting),
      oldestSeconds: Math.round(events.oldest ?? 0),
      retrying: Number(events.retrying),
      dead: Number(events.dead),
    },
    workflows: { failed24h: Number(workflows.failed), running: Number(workflows.running), waiting: Number(workflows.waiting) },
    permissions: { queued: Number(permissions.queued) },
    workspaces: {
      total: Number(workspaces.total),
      suspended: Number(workspaces.suspended),
      closing: Number(workspaces.closing),
      deleted: Number(workspaces.deleted),
    },
    rates: { newestDay: rates.newest },
  };
}
