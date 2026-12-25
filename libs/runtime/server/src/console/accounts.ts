import type { PoolClient } from 'pg';
import type { IdentityHooks, IdentityService, Role } from '@ew/platform/identity';
import { checkReason, requireCapability, type LogEntry, type StaffActor, type StaffService } from '@ew/platform/staff';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, isUuid, type Clock } from '@ew/shared/utils';
import { passwordResetMail, type Mailer } from '../mailer';

/** A customer's account as staff see it: who they are and how it is secured, never secrets. */
export interface AccountSummary {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly createdAt: string;
  readonly locked: boolean;
  readonly mfa: boolean;
  readonly hasPassword: boolean;
  readonly workspaces: number;
  readonly lastSeenAt: string | null;
  /** Password sign-in paused after wrong passwords, until then. */
  readonly pausedUntil: string | null;
}

export interface AccountDetail {
  readonly account: AccountSummary;
  readonly memberships: readonly { readonly tenantId: string; readonly name: string; readonly role: string }[];
  readonly activeSessions: number;
  readonly providers: readonly string[];
  readonly activity: readonly LogEntry[];
}

interface Row {
  id: string;
  email: string;
  display_name: string;
  created_at: Date;
  disabled_at: Date | null;
  mfa: boolean;
  has_password: boolean;
  workspaces: string;
  last_seen: Date | null;
  sign_in_locked_until: Date | null;
}

const ACCOUNT_SQL = `
SELECT u.id, u.email, u.display_name, u.created_at, u.disabled_at, u.sign_in_locked_until,
  u.password_hash IS NOT NULL AS has_password,
  EXISTS (SELECT 1 FROM ew.user_mfa f WHERE f.user_id = u.id AND f.enabled_at IS NOT NULL) AS mfa,
  (SELECT count(*) FROM ew.memberships m WHERE m.user_id = u.id) AS workspaces,
  (SELECT max(coalesce(s.last_seen_at, s.created_at)) FROM ew.sessions s WHERE s.user_id = u.id) AS last_seen
FROM ew.users u`;

export interface AccountsDeps {
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly staff: Pick<StaffService, 'tx' | 'record' | 'confirmCode' | 'log'>;
  readonly identity: Pick<IdentityService, 'requestPasswordReset'>;
  readonly hooks: IdentityHooks;
  readonly mailer: Mailer;
  /** Where the customer web app is served, for links in account emails. */
  readonly webUrl: string;
}

/**
 * Customer accounts in the operator console (ADR 0034). Staff can find an account and help its
 * owner back in: end sessions, send a reset link, reset two-factor, lock or unlock. They never see
 * or set a password. Every change is logged with a reason in the same transaction.
 */
export class ConsoleAccounts {
  constructor(private readonly deps: AccountsDeps) {}

  private now(): Date {
    return this.deps.clock.now();
  }

  private summary(r: Row): AccountSummary {
    const paused = r.sign_in_locked_until !== null && new Date(r.sign_in_locked_until) > this.now();
    return {
      id: r.id,
      email: r.email,
      name: r.display_name,
      createdAt: new Date(r.created_at).toISOString(),
      locked: r.disabled_at !== null,
      mfa: r.mfa,
      hasPassword: r.has_password,
      workspaces: Number(r.workspaces),
      lastSeenAt: r.last_seen ? new Date(r.last_seen).toISOString() : null,
      pausedUntil: paused && r.sign_in_locked_until ? new Date(r.sign_in_locked_until).toISOString() : null,
    };
  }

  private async row(userId: string): Promise<Row> {
    if (!isUuid(userId)) throw new DomainError('NOT_FOUND', 'No such account');
    const r = (await this.deps.db.owner.query<Row>(`${ACCOUNT_SQL} WHERE u.id = $1`, [userId])).rows[0];
    if (!r) throw new DomainError('NOT_FOUND', 'No such account');
    return r;
  }

  async search(actor: StaffActor, query: string): Promise<AccountSummary[]> {
    requireCapability(actor.staff.roles, 'accounts.read');
    const q = query.trim().slice(0, 120);
    const rows = (
      await this.deps.db.owner.query<Row>(
        `${ACCOUNT_SQL} WHERE $1 = '' OR u.email ILIKE '%' || $1 || '%' OR u.display_name ILIKE '%' || $1 || '%' OR u.id::text = $1
         ORDER BY u.created_at DESC LIMIT 100`,
        [q],
      )
    ).rows;
    return rows.map((r) => this.summary(r));
  }

  async account(actor: StaffActor, userId: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.read');
    const account = this.summary(await this.row(userId));
    const [memberships, sessions, providers, activity] = await Promise.all([
      this.deps.db.owner.query<{ tenant_id: string; name: string; role: string }>(
        `SELECT m.tenant_id, t.name, m.role FROM ew.memberships m JOIN ew.tenants t ON t.id = m.tenant_id
         WHERE m.user_id = $1 ORDER BY t.name`,
        [userId],
      ),
      this.deps.db.owner.query<{ n: string }>(
        'SELECT count(*) AS n FROM ew.sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > $2',
        [userId, this.now().toISOString()],
      ),
      this.deps.db.owner.query<{ provider: string }>(
        'SELECT DISTINCT provider FROM ew.user_identities WHERE user_id = $1 ORDER BY provider',
        [userId],
      ),
      this.deps.staff.log.list({ targetId: userId, limit: 50 }),
    ]);
    return {
      account,
      memberships: memberships.rows.map((m) => ({ tenantId: m.tenant_id, name: m.name, role: m.role })),
      activeSessions: Number(sessions.rows[0]?.n ?? 0),
      providers: providers.rows.map((p) => p.provider),
      activity,
    };
  }

  private async change(
    actor: StaffActor,
    userId: string,
    action: string,
    reason: string,
    apply: (c: PoolClient) => Promise<void>,
  ): Promise<AccountDetail> {
    await this.row(userId);
    await this.deps.staff.tx(async (q, c) => {
      await apply(c);
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action,
        targetType: 'account',
        targetId: userId,
        reason,
        ip: actor.ip ?? null,
      });
    });
    return this.account(actor, userId);
  }

  private endSessionsSql = (c: PoolClient, userId: string) =>
    c.query('UPDATE ew.sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL', [userId, this.now().toISOString()]);

  /** Sign the person out everywhere, for example after a lost laptop. */
  async endSessions(actor: StaffActor, userId: string, reasonInput: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.manage');
    const reason = checkReason(reasonInput);
    return this.change(actor, userId, 'account.endSessions', reason, async (c) => {
      await this.endSessionsSql(c, userId);
    });
  }

  /** Email the person a password reset link. Staff never see the link. */
  async sendPasswordReset(actor: StaffActor, userId: string, reasonInput: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.manage');
    const reason = checkReason(reasonInput);
    const r = await this.row(userId);
    if (r.disabled_at !== null) throw new DomainError('CONFLICT', 'This account is locked; unlock it first');
    const detail = await this.change(actor, userId, 'account.sendPasswordReset', reason, () => Promise.resolve());
    const reset = await this.deps.identity.requestPasswordReset(r.email);
    if (reset) await this.deps.mailer.send(passwordResetMail(reset.user, reset.token, this.deps.webUrl));
    return detail;
  }

  /**
   * Turn off two-factor sign-in for a person who lost their authenticator and recovery codes, after
   * support has confirmed who they are. Their sessions end; they sign in with their password and
   * set two-factor up again.
   */
  async resetTwoFactor(actor: StaffActor, userId: string, reasonInput: string, code: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.manage');
    const reason = checkReason(reasonInput);
    if (!(await this.row(userId)).mfa) throw new DomainError('CONFLICT', 'This account does not use two-factor sign-in');
    await this.deps.staff.confirmCode(actor.staff.id, code);
    return this.change(actor, userId, 'account.resetTwoFactor', reason, async (c) => {
      await c.query('DELETE FROM ew.user_mfa WHERE user_id = $1', [userId]);
      await c.query('DELETE FROM ew.mfa_challenges WHERE user_id = $1', [userId]);
      await this.endSessionsSql(c, userId);
    });
  }

  /** Lock an account (abuse, a compromised account): no sign-in of any kind, every session ends. */
  async lock(actor: StaffActor, userId: string, reasonInput: string, code: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.lock');
    const reason = checkReason(reasonInput);
    if ((await this.row(userId)).disabled_at !== null) throw new DomainError('CONFLICT', 'This account is locked already');
    await this.deps.staff.confirmCode(actor.staff.id, code);
    return this.change(actor, userId, 'account.lock', reason, async (c) => {
      await c.query('UPDATE ew.users SET disabled_at = $2 WHERE id = $1', [userId, this.now().toISOString()]);
      await this.endSessionsSql(c, userId);
    });
  }

  async unlock(actor: StaffActor, userId: string, reasonInput: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.lock');
    const reason = checkReason(reasonInput);
    if ((await this.row(userId)).disabled_at === null) throw new DomainError('CONFLICT', 'This account is not locked');
    return this.change(actor, userId, 'account.unlock', reason, async (c) => {
      await c.query('UPDATE ew.users SET disabled_at = NULL, failed_sign_ins = 0, sign_in_locked_until = NULL WHERE id = $1', [userId]);
    });
  }

  /** The workspace's members, for choosing a new owner. Only staff who may change owners see it. */
  async members(actor: StaffActor, tenantId: string): Promise<{ userId: string; name: string; email: string; role: string }[]> {
    requireCapability(actor.staff.roles, 'clients.ownership');
    if (!isUuid(tenantId)) throw new DomainError('NOT_FOUND', 'No such workspace');
    return (
      await this.deps.db.owner.query<{ user_id: string; display_name: string; email: string; role: string }>(
        `SELECT m.user_id, u.display_name, u.email, m.role FROM ew.memberships m JOIN ew.users u ON u.id = m.user_id
         WHERE m.tenant_id = $1 ORDER BY (m.role = 'owner') DESC, u.display_name`,
        [tenantId],
      )
    ).rows.map((r) => ({ userId: r.user_id, name: r.display_name, email: r.email, role: r.role }));
  }

  /**
   * Make a member an owner when no owner can (the only owner left the company), after support has
   * confirmed the request with the business. Other owners can be made admins in the same step.
   */
  async transferOwnership(
    actor: StaffActor,
    tenantId: string,
    input: { userId: string; demoteOthers: boolean; reason: string },
    code: string,
  ): Promise<void> {
    requireCapability(actor.staff.roles, 'clients.ownership');
    const reason = checkReason(input.reason);
    if (!isUuid(tenantId) || !isUuid(input.userId)) throw new DomainError('NOT_FOUND', 'No such workspace or member');
    await this.deps.staff.confirmCode(actor.staff.id, code);
    const owners = await this.deps.staff.tx(async (q, c) => {
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const rows = (
        await c.query<{ user_id: string; role: Role; email: string; display_name: string }>(
          `SELECT m.user_id, m.role, u.email, u.display_name FROM ew.memberships m JOIN ew.users u ON u.id = m.user_id
           WHERE m.tenant_id = $1 FOR UPDATE OF m`,
          [tenantId],
        )
      ).rows;
      const to = rows.find((r) => r.user_id === input.userId);
      if (!to) throw new DomainError('NOT_FOUND', 'That person is not a member of this workspace');
      const changes: { userId: string; from: Role; to: Role }[] = [];
      if (to.role !== 'owner') changes.push({ userId: to.user_id, from: to.role, to: 'owner' });
      if (input.demoteOthers)
        for (const r of rows)
          if (r.role === 'owner' && r.user_id !== to.user_id) changes.push({ userId: r.user_id, from: 'owner', to: 'admin' });
      if (changes.length === 0) throw new DomainError('CONFLICT', 'That person is the only owner already');
      for (const ch of changes) {
        await c.query('UPDATE ew.memberships SET role = $3 WHERE tenant_id = $1 AND user_id = $2', [tenantId, ch.userId, ch.to]);
        await this.deps.hooks.membershipChanged?.(q, { tenantId, userId: ch.userId, from: ch.from, to: ch.to });
      }
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: 'client.transferOwnership',
        targetType: 'workspace',
        targetId: tenantId,
        tenantId,
        reason,
        detail: { changes },
        ip: actor.ip ?? null,
      });
      const after = new Map<string, Role>(rows.map((r) => [r.user_id, r.role]));
      for (const ch of changes) after.set(ch.userId, ch.to);
      return rows.filter((r) => r.role === 'owner' || after.get(r.user_id) === 'owner');
    });
    for (const o of owners)
      await this.deps.mailer.send({
        to: o.email,
        subject: 'The owners of your EpochWeave workspace changed',
        text: `Hello ${o.display_name},\n\nAt the request of your business, EpochWeave support changed who owns one of your workspaces. Reason given: ${reason}\n\nIf this was not expected, reply to this email or contact support at once.\n`,
      });
  }
}
