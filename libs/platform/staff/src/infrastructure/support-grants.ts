import type { Pool, PoolClient } from 'pg';
import { DomainError, isUuid, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { checkReason, requireCapability } from '../domain/roles';
import type { StaffActor, StaffService } from './staff-service';

export const GRANT_HOURS = [1, 24, 72] as const;
/** A request nobody answers lapses after this many days. */
export const REQUEST_DAYS = 7;

export type GrantStatus = 'requested' | 'approved' | 'declined' | 'ended' | 'expired';

export interface SupportGrant {
  readonly id: string;
  readonly tenantId: string;
  readonly staffId: string;
  readonly staffName: string;
  readonly reason: string;
  readonly hours: number;
  readonly status: GrantStatus;
  readonly requestedAt: string;
  readonly decidedAt?: string;
  readonly expiresAt?: string;
}

export interface WorkspaceLogEntry {
  readonly at: string;
  readonly staffName: string;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly reason: string;
}

interface Row {
  id: string;
  tenant_id: string;
  staff_id: string;
  staff_name: string;
  reason: string;
  hours: number;
  status: GrantStatus;
  requested_at: Date;
  decided_at: Date | null;
  expires_at: Date | null;
}

/** The status as of now: approved grants and open requests lapse without a write. */
function effective(r: Row, now: Date): GrantStatus {
  if (r.status === 'approved' && r.expires_at && new Date(r.expires_at) <= now) return 'expired';
  if (r.status === 'requested' && new Date(r.requested_at).getTime() + REQUEST_DAYS * 86_400_000 <= now.getTime()) return 'expired';
  return r.status;
}

const toGrant = (r: Row, now: Date): SupportGrant => ({
  id: r.id,
  tenantId: r.tenant_id,
  staffId: r.staff_id,
  staffName: r.staff_name,
  reason: r.reason,
  hours: r.hours,
  status: effective(r, now),
  requestedAt: new Date(r.requested_at).toISOString(),
  ...(r.decided_at ? { decidedAt: new Date(r.decided_at).toISOString() } : {}),
  ...(r.expires_at ? { expiresAt: new Date(r.expires_at).toISOString() } : {}),
});

/**
 * Customer-approved support access (ADR 0031). Staff ask; the workspace's owners decide in their
 * own app; an approved grant lets that staff member read the workspace's setup for its hours.
 */
export class SupportGrants {
  constructor(
    private readonly owner: Pool,
    private readonly staff: StaffService,
    private readonly clock: Clock = systemClock,
  ) {}

  // --- Staff side ------------------------------------------------------------------------------

  async request(actor: StaffActor, tenantId: string, input: { reason: string; hours: number }): Promise<SupportGrant> {
    requireCapability(actor.staff.roles, 'support.access');
    const reason = checkReason(input.reason);
    if (!(GRANT_HOURS as readonly number[]).includes(input.hours))
      throw new DomainError('VALIDATION_FAILED', 'Ask for 1, 24 or 72 hours', { field: 'hours' });
    if (!isUuid(tenantId)) throw new DomainError('NOT_FOUND', 'No such workspace');
    const now = this.clock.now();
    return this.staff.tx(async (c) => {
      const ws = (await c.query('SELECT 1 FROM ew.tenants WHERE id = $1', [tenantId])).rowCount ?? 0;
      if (ws === 0) throw new DomainError('NOT_FOUND', 'No such workspace');
      const open = (
        await c.query<Row>(
          "SELECT * FROM ew.support_grants WHERE tenant_id = $1 AND staff_id = $2 AND status IN ('requested', 'approved')",
          [tenantId, actor.staff.id],
        )
      ).rows.filter((r) => ['requested', 'approved'].includes(effective(r, now)));
      if (open.length > 0) throw new DomainError('CONFLICT', 'You already have an open request or access for this workspace');
      const r = (
        await c.query<Row>(
          `INSERT INTO ew.support_grants (id, tenant_id, staff_id, staff_name, reason, hours, status, requested_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'requested', $7) RETURNING *`,
          [uuidv7(), tenantId, actor.staff.id, actor.staff.name, reason, input.hours, now.toISOString()],
        )
      ).rows[0];
      if (!r) throw new Error('insert returned nothing');
      await this.staff.record(c, {
        staffId: actor.staff.id,
        action: 'support.request',
        targetType: 'workspace',
        targetId: tenantId,
        tenantId,
        reason,
        detail: { hours: input.hours, grant: r.id },
        ip: actor.ip ?? null,
      });
      return toGrant(r, now);
    });
  }

  /** Grants of one workspace, newest first (support and owners looking at a client). */
  async forWorkspace(actor: StaffActor, tenantId: string): Promise<SupportGrant[]> {
    requireCapability(actor.staff.roles, 'clients.read');
    const now = this.clock.now();
    return (
      await this.owner.query<Row>('SELECT * FROM ew.support_grants WHERE tenant_id = $1 ORDER BY requested_at DESC LIMIT 100', [tenantId])
    ).rows.map((r) => toGrant(r, now));
  }

  /** The acting staff member's own requests and grants. */
  async mine(actor: StaffActor): Promise<SupportGrant[]> {
    const now = this.clock.now();
    return (
      await this.owner.query<Row>('SELECT * FROM ew.support_grants WHERE staff_id = $1 ORDER BY requested_at DESC LIMIT 200', [
        actor.staff.id,
      ])
    ).rows.map((r) => toGrant(r, now));
  }

  /** The staff member's approved, unexpired grant on the workspace, or FORBIDDEN. */
  async requireActive(actor: StaffActor, tenantId: string): Promise<SupportGrant> {
    requireCapability(actor.staff.roles, 'support.access');
    const now = this.clock.now();
    const rows = (
      await this.owner.query<Row>("SELECT * FROM ew.support_grants WHERE tenant_id = $1 AND staff_id = $2 AND status = 'approved'", [
        tenantId,
        actor.staff.id,
      ])
    ).rows;
    const live = rows.find((r) => effective(r, now) === 'approved');
    if (!live) throw new DomainError('FORBIDDEN', 'The workspace’s owners have not given you access, or it has ended');
    return toGrant(live, now);
  }

  /**
   * Read something inside the workspace under the grant. The read is logged in the same
   * transaction, so nothing is shown that was not logged.
   */
  async read<T>(actor: StaffActor, tenantId: string, what: string, fn: () => Promise<T>): Promise<T> {
    const grant = await this.requireActive(actor, tenantId);
    const out = await fn();
    await this.staff.tx((c) =>
      this.staff.record(c, {
        staffId: actor.staff.id,
        action: 'support.read',
        targetType: 'workspace',
        targetId: tenantId,
        tenantId,
        reason: grant.reason,
        detail: { what, grant: grant.id },
        ip: actor.ip ?? null,
      }),
    );
    return out;
  }

  // --- Customer side (inside the workspace's own transaction, as the runtime role) -------------

  async list(c: PoolClient): Promise<SupportGrant[]> {
    const now = this.clock.now();
    return (await c.query<Row>('SELECT * FROM ew.support_grants ORDER BY requested_at DESC LIMIT 100')).rows.map((r) => toGrant(r, now));
  }

  async decide(c: PoolClient, grantId: string, userId: string, approve: boolean): Promise<SupportGrant> {
    const now = this.clock.now();
    if (!isUuid(grantId)) throw new DomainError('NOT_FOUND', 'No such request');
    const r = (await c.query<Row>('SELECT * FROM ew.support_grants WHERE id = $1 FOR UPDATE', [grantId])).rows[0];
    if (!r) throw new DomainError('NOT_FOUND', 'No such request');
    if (effective(r, now) !== 'requested') throw new DomainError('CONFLICT', 'This request was already answered or has lapsed');
    const updated = (
      await c.query<Row>(
        'UPDATE ew.support_grants SET status = $2, decided_by = $3, decided_at = $4, expires_at = $5 WHERE id = $1 RETURNING *',
        [
          grantId,
          approve ? 'approved' : 'declined',
          userId,
          now.toISOString(),
          approve ? new Date(now.getTime() + r.hours * 3_600_000).toISOString() : null,
        ],
      )
    ).rows[0];
    if (!updated) throw new Error('update returned nothing');
    return toGrant(updated, now);
  }

  async end(c: PoolClient, grantId: string): Promise<SupportGrant> {
    const now = this.clock.now();
    if (!isUuid(grantId)) throw new DomainError('NOT_FOUND', 'No such access');
    const r = (await c.query<Row>('SELECT * FROM ew.support_grants WHERE id = $1 FOR UPDATE', [grantId])).rows[0];
    if (!r) throw new DomainError('NOT_FOUND', 'No such access');
    if (effective(r, now) !== 'approved') throw new DomainError('CONFLICT', 'This access is not open');
    const updated = (
      await c.query<Row>("UPDATE ew.support_grants SET status = 'ended', ended_at = $2 WHERE id = $1 RETURNING *", [
        grantId,
        now.toISOString(),
      ])
    ).rows[0];
    if (!updated) throw new Error('update returned nothing');
    return toGrant(updated, now);
  }

  /** What staff did in this workspace. */
  async workspaceLog(c: PoolClient, limit = 200): Promise<WorkspaceLogEntry[]> {
    const rows = (
      await c.query<{ at: Date; staff_name: string | null; action: string; target_type: string; target_id: string; reason: string }>(
        'SELECT * FROM ew.staff_log_for_workspace($1)',
        [limit],
      )
    ).rows;
    return rows.map((r) => ({
      at: new Date(r.at).toISOString(),
      staffName: r.staff_name ?? 'EpochWeave',
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      reason: r.reason,
    }));
  }
}
