import { sql } from 'kysely';
import type { Query, TableRow, TenantDatabase } from '@ew/platform/tenancy';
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

type Row = TableRow<'ew.support_grants'>;

/** The status as of now: approved grants and open requests lapse without a write. */
function effective(r: Row, now: Date): GrantStatus {
  if (r.status === 'approved' && r.expires_at && new Date(r.expires_at) <= now) return 'expired';
  if (r.status === 'requested' && new Date(r.requested_at).getTime() + REQUEST_DAYS * 86_400_000 <= now.getTime()) return 'expired';
  return r.status as GrantStatus;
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
    private readonly db: TenantDatabase,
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
    return this.staff.tx(async (q) => {
      const ws = await q.selectFrom('ew.tenants').select('id').where('id', '=', tenantId).executeTakeFirst();
      if (!ws) throw new DomainError('NOT_FOUND', 'No such workspace');
      const open = (
        await q
          .selectFrom('ew.support_grants')
          .selectAll()
          .where('tenant_id', '=', tenantId)
          .where('staff_id', '=', actor.staff.id)
          .where('status', 'in', ['requested', 'approved'])
          .execute()
      ).filter((r) => ['requested', 'approved'].includes(effective(r, now)));
      if (open.length > 0) throw new DomainError('CONFLICT', 'You already have an open request or access for this workspace');
      const r = await q
        .insertInto('ew.support_grants')
        .values({
          id: uuidv7(),
          tenant_id: tenantId,
          staff_id: actor.staff.id,
          staff_name: actor.staff.name,
          reason,
          hours: input.hours,
          status: 'requested',
          requested_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.staff.record(q, {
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
    const rows = await this.db.systemDb
      .selectFrom('ew.support_grants')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .orderBy('requested_at', 'desc')
      .limit(100)
      .execute();
    return rows.map((r) => toGrant(r, now));
  }

  /** The acting staff member's own requests and grants. */
  async mine(actor: StaffActor): Promise<SupportGrant[]> {
    const now = this.clock.now();
    const rows = await this.db.systemDb
      .selectFrom('ew.support_grants')
      .selectAll()
      .where('staff_id', '=', actor.staff.id)
      .orderBy('requested_at', 'desc')
      .limit(200)
      .execute();
    return rows.map((r) => toGrant(r, now));
  }

  /** The staff member's approved, unexpired grant on the workspace, or FORBIDDEN. */
  async requireActive(actor: StaffActor, tenantId: string): Promise<SupportGrant> {
    requireCapability(actor.staff.roles, 'support.access');
    const now = this.clock.now();
    const rows = await this.db.systemDb
      .selectFrom('ew.support_grants')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('staff_id', '=', actor.staff.id)
      .where('status', '=', 'approved')
      .execute();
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
    await this.staff.tx((q) =>
      this.staff.record(q, {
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

  async list(q: Query): Promise<SupportGrant[]> {
    const now = this.clock.now();
    const rows = await q.selectFrom('ew.support_grants').selectAll().orderBy('requested_at', 'desc').limit(100).execute();
    return rows.map((r) => toGrant(r, now));
  }

  private async lockOne(q: Query, grantId: string, missing: string): Promise<Row> {
    if (!isUuid(grantId)) throw new DomainError('NOT_FOUND', missing);
    const r = await q.selectFrom('ew.support_grants').selectAll().where('id', '=', grantId).forUpdate().executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', missing);
    return r;
  }

  async decide(q: Query, grantId: string, userId: string, approve: boolean): Promise<SupportGrant> {
    const now = this.clock.now();
    const r = await this.lockOne(q, grantId, 'No such request');
    if (effective(r, now) !== 'requested') throw new DomainError('CONFLICT', 'This request was already answered or has lapsed');
    const updated = await q
      .updateTable('ew.support_grants')
      .set({
        status: approve ? 'approved' : 'declined',
        decided_by: userId,
        decided_at: now,
        expires_at: approve ? new Date(now.getTime() + r.hours * 3_600_000) : null,
      })
      .where('id', '=', grantId)
      .returningAll()
      .executeTakeFirstOrThrow();
    return toGrant(updated, now);
  }

  async end(q: Query, grantId: string): Promise<SupportGrant> {
    const now = this.clock.now();
    const r = await this.lockOne(q, grantId, 'No such access');
    if (effective(r, now) !== 'approved') throw new DomainError('CONFLICT', 'This access is not open');
    const updated = await q
      .updateTable('ew.support_grants')
      .set({ status: 'ended', ended_at: now })
      .where('id', '=', grantId)
      .returningAll()
      .executeTakeFirstOrThrow();
    return toGrant(updated, now);
  }

  /** What staff did in this workspace (a security-definer function reads the staff log for it). */
  async workspaceLog(q: Query, limit = 200): Promise<WorkspaceLogEntry[]> {
    const rows = (
      await sql<{
        at: Date;
        staff_name: string | null;
        action: string;
        target_type: string;
        target_id: string;
        reason: string;
      }>`SELECT * FROM ew.staff_log_for_workspace(${limit})`.execute(q)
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
