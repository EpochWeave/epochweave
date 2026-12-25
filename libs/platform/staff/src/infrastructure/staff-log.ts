import { sql } from 'kysely';
import { jsonb, type Query, type TableRow } from '@ew/platform/tenancy';
import { csvLine } from '@ew/shared/contracts';
import { chainHash, GENESIS, type LogContent } from '../domain/roles';

export interface LogEntry extends LogContent {
  readonly seq: number;
  readonly staffName: string | null;
  readonly hash: string;
}

export interface LogInput {
  readonly staffId: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly tenantId?: string | null;
  readonly reason: string;
  readonly detail?: Readonly<Record<string, unknown>>;
  readonly ip?: string | null;
}

export interface LogFilter {
  readonly staffId?: string;
  readonly tenantId?: string;
  readonly action?: string;
  readonly targetId?: string;
  /** Entries before this sequence number (paging backwards). */
  readonly before?: number;
  readonly limit?: number;
}

type Row = TableRow<'ew.staff_log'> & { staff_name: string | null };

const content = (r: Row): LogContent => ({
  at: new Date(r.at).toISOString(),
  staffId: r.staff_id,
  action: r.action,
  targetType: r.target_type,
  targetId: r.target_id,
  tenantId: r.tenant_id,
  reason: r.reason,
  detail: r.detail as LogContent['detail'],
  ip: r.ip,
});

const toEntry = (r: Row): LogEntry => ({ ...content(r), seq: Number(r.seq), staffName: r.staff_name, hash: r.hash });

/** One lock key for appends, so entries chain in order. */
const APPEND_LOCK = 7465_0031;

/**
 * The staff action log (ADR 0031). Appends happen inside the caller's transaction, so an entry
 * commits or rolls back with the change it records.
 */
export class StaffLog {
  /** Reads go through this: the owner pool, or a transaction's query builder. */
  constructor(private readonly q: Query) {}

  async append(q: Query, input: LogInput, at: Date): Promise<void> {
    await sql`SELECT pg_advisory_xact_lock(${APPEND_LOCK})`.execute(q);
    const last = await q.selectFrom('ew.staff_log').select('hash').orderBy('seq', 'desc').limit(1).executeTakeFirst();
    const prev = last?.hash ?? GENESIS;
    const e: LogContent = {
      at: at.toISOString(),
      staffId: input.staffId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      tenantId: input.tenantId ?? null,
      reason: input.reason,
      detail: input.detail ?? {},
      ip: input.ip ?? null,
    };
    await q
      .insertInto('ew.staff_log')
      .values({
        at: e.at,
        staff_id: e.staffId,
        action: e.action,
        target_type: e.targetType,
        target_id: e.targetId,
        tenant_id: e.tenantId,
        reason: e.reason,
        detail: jsonb(e.detail),
        ip: e.ip,
        prev_hash: prev,
        hash: chainHash(prev, e),
      })
      .execute();
  }

  async list(filter: LogFilter = {}): Promise<LogEntry[]> {
    let query = this.q
      .selectFrom('ew.staff_log as l')
      .leftJoin('ew.staff as s', 's.id', 'l.staff_id')
      .selectAll('l')
      .select('s.name as staff_name');
    if (filter.staffId) query = query.where('l.staff_id', '=', filter.staffId);
    if (filter.tenantId) query = query.where('l.tenant_id', '=', filter.tenantId);
    if (filter.action) query = query.where('l.action', '=', filter.action);
    if (filter.targetId) query = query.where('l.target_id', '=', filter.targetId);
    if (filter.before !== undefined) query = query.where('l.seq', '<', String(filter.before));
    const rows = await query
      .orderBy('l.seq', 'desc')
      .limit(Math.min(Math.max(filter.limit ?? 100, 1), 1000))
      .execute();
    return rows.map(toEntry);
  }

  /** Walk the whole chain. The first broken entry is named. */
  async verify(): Promise<{ ok: true; entries: number } | { ok: false; entries: number; brokenAt: number; problem: string }> {
    let prev = GENESIS;
    let n = 0;
    let after = '0';
    for (;;) {
      const rows = await this.q.selectFrom('ew.staff_log').selectAll().where('seq', '>', after).orderBy('seq').limit(1000).execute();
      if (rows.length === 0) return { ok: true, entries: n };
      for (const row of rows) {
        const r = { ...row, staff_name: null };
        n++;
        if (r.prev_hash !== prev)
          return { ok: false, entries: n, brokenAt: Number(r.seq), problem: 'an entry before it is missing or changed' };
        if (chainHash(prev, content(r)) !== r.hash)
          return { ok: false, entries: n, brokenAt: Number(r.seq), problem: 'its content was changed' };
        prev = r.hash;
        after = r.seq;
      }
    }
  }

  /** CSV of entries matching the filter, newest first. */
  async csv(filter: LogFilter = {}): Promise<string> {
    const rows = await this.list({ ...filter, limit: filter.limit ?? 1000 });
    const head = ['seq', 'at', 'staff', 'action', 'target_type', 'target_id', 'workspace', 'reason', 'detail', 'ip', 'hash'];
    const lines = rows.map((r) =>
      csvLine([r.seq, r.at, r.staffName ?? 'server', r.action, r.targetType, r.targetId, r.tenantId, r.reason, r.detail, r.ip, r.hash]),
    );
    return [head.join(','), ...lines].join('\n') + '\n';
  }
}
