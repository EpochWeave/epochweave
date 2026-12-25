import type { Pool, PoolClient } from 'pg';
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

interface Row {
  seq: string;
  at: Date;
  staff_id: string | null;
  staff_name: string | null;
  action: string;
  target_type: string;
  target_id: string;
  tenant_id: string | null;
  reason: string;
  detail: Record<string, unknown>;
  ip: string | null;
  prev_hash: string;
  hash: string;
}

const content = (r: Row): LogContent => ({
  at: new Date(r.at).toISOString(),
  staffId: r.staff_id,
  action: r.action,
  targetType: r.target_type,
  targetId: r.target_id,
  tenantId: r.tenant_id,
  reason: r.reason,
  detail: r.detail,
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
  /** The owner pool, or a client inside a transaction. */
  constructor(private readonly owner: Pool | PoolClient) {}

  async append(c: PoolClient, input: LogInput, at: Date): Promise<void> {
    await c.query('SELECT pg_advisory_xact_lock($1)', [APPEND_LOCK]);
    const prev = (await c.query<{ hash: string }>('SELECT hash FROM ew.staff_log ORDER BY seq DESC LIMIT 1')).rows[0]?.hash ?? GENESIS;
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
    await c.query(
      `INSERT INTO ew.staff_log (at, staff_id, action, target_type, target_id, tenant_id, reason, detail, ip, prev_hash, hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [e.at, e.staffId, e.action, e.targetType, e.targetId, e.tenantId, e.reason, JSON.stringify(e.detail), e.ip, prev, chainHash(prev, e)],
    );
  }

  async list(filter: LogFilter = {}): Promise<LogEntry[]> {
    const where: string[] = [];
    const args: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      args.push(v);
      where.push(sql.replace('?', `$${args.length}`));
    };
    if (filter.staffId) add('l.staff_id = ?', filter.staffId);
    if (filter.tenantId) add('l.tenant_id = ?', filter.tenantId);
    if (filter.action) add('l.action = ?', filter.action);
    if (filter.targetId) add('l.target_id = ?', filter.targetId);
    if (filter.before !== undefined) add('l.seq < ?', filter.before);
    args.push(Math.min(Math.max(filter.limit ?? 100, 1), 1000));
    const rows = (
      await this.owner.query<Row>(
        `SELECT l.*, s.name AS staff_name FROM ew.staff_log l LEFT JOIN ew.staff s ON s.id = l.staff_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY l.seq DESC LIMIT $${args.length}`,
        args,
      )
    ).rows;
    return rows.map(toEntry);
  }

  /** Walk the whole chain. The first broken entry is named. */
  async verify(): Promise<{ ok: true; entries: number } | { ok: false; entries: number; brokenAt: number; problem: string }> {
    let prev = GENESIS;
    let n = 0;
    let after = 0;
    for (;;) {
      const rows = (
        await this.owner.query<Row>('SELECT l.*, NULL AS staff_name FROM ew.staff_log l WHERE seq > $1 ORDER BY seq LIMIT 1000', [after])
      ).rows;
      if (rows.length === 0) return { ok: true, entries: n };
      for (const r of rows) {
        n++;
        if (r.prev_hash !== prev) return { ok: false, entries: n, brokenAt: Number(r.seq), problem: 'an entry before it is missing or changed' };
        if (chainHash(prev, content(r)) !== r.hash) return { ok: false, entries: n, brokenAt: Number(r.seq), problem: 'its content was changed' };
        prev = r.hash;
        after = Number(r.seq);
      }
    }
  }

  /** CSV of entries matching the filter, newest first. */
  async csv(filter: LogFilter = {}): Promise<string> {
    const rows = await this.list({ ...filter, limit: filter.limit ?? 1000 });
    const cell = (v: unknown): string => {
      const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
      // Quote everything; a leading formula character is neutralised for spreadsheet apps.
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const head = ['seq', 'at', 'staff', 'action', 'target_type', 'target_id', 'workspace', 'reason', 'detail', 'ip', 'hash'];
    const lines = rows.map((r) =>
      [r.seq, r.at, r.staffName ?? 'server', r.action, r.targetType, r.targetId, r.tenantId, r.reason, r.detail, r.ip, r.hash].map(cell).join(','),
    );
    return [head.join(','), ...lines].join('\n') + '\n';
  }
}
