import { sql } from 'kysely';
import type { IdentityHooks, IdentityService, Role } from '@ew/platform/identity';
import { checkReason, requireCapability, type LogEntry, type StaffActor, type StaffService } from '@ew/platform/staff';
import type { Query, TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, isUuid, type Clock } from '@ew/shared/utils';
import { passwordResetMail, type Mailer } from '@ew/platform/identity';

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

/** Accounts with what staff see about each: how it signs in, its workspaces, when it was last used. */
const accountRows = (q: Query) =>
  q.selectFrom('ew.users as u').select((eb) => [
    'u.id',
    'u.email',
    'u.display_name',
    'u.created_at',
    'u.disabled_at',
    'u.sign_in_locked_until',
    eb('u.password_hash', 'is not', null).$castTo<boolean>().as('has_password'),
    eb
      .exists(
        eb.selectFrom('ew.user_mfa as f').select('f.user_id').whereRef('f.user_id', '=', 'u.id').where('f.enabled_at', 'is not', null),
      )
      .$castTo<boolean>()
      .as('mfa'),
    eb
      .selectFrom('ew.memberships as m')
      .select((x) => x.fn.countAll<string>().as('n'))
      .whereRef('m.user_id', '=', 'u.id')
      .as('workspaces'),
    eb
      .selectFrom('ew.sessions as s')
      .select((x) => x.fn.max(x.fn.coalesce('s.last_seen_at', 's.created_at')).as('at'))
      .whereRef('s.user_id', '=', 'u.id')
      .as('last_seen'),
  ]);

type Row = Awaited<ReturnType<ReturnType<typeof accountRows>['executeTakeFirstOrThrow']>>;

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
    const r = await accountRows(this.deps.db.systemDb).where('u.id', '=', userId).executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', 'No such account');
    return r;
  }

  async search(actor: StaffActor, query: string): Promise<AccountSummary[]> {
    requireCapability(actor.staff.roles, 'accounts.read');
    const q = query.trim().slice(0, 120);
    let found = accountRows(this.deps.db.systemDb);
    if (q !== '')
      found = found.where((eb) =>
        eb.or([eb('u.email', 'ilike', `%${q}%`), eb('u.display_name', 'ilike', `%${q}%`), eb(sql`u.id::text`, '=', q)]),
      );
    const rows = await found.orderBy('u.created_at', 'desc').limit(100).execute();
    return rows.map((r) => this.summary(r));
  }

  async account(actor: StaffActor, userId: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.read');
    const account = this.summary(await this.row(userId));
    const q = this.deps.db.systemDb;
    const [memberships, sessions, providers, activity] = await Promise.all([
      q
        .selectFrom('ew.memberships as m')
        .innerJoin('ew.tenants as t', 't.id', 'm.tenant_id')
        .select(['m.tenant_id', 't.name', 'm.role'])
        .where('m.user_id', '=', userId)
        .orderBy('t.name')
        .execute(),
      q
        .selectFrom('ew.sessions')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('user_id', '=', userId)
        .where('revoked_at', 'is', null)
        .where('expires_at', '>', this.now())
        .executeTakeFirst(),
      q.selectFrom('ew.user_identities').select('provider').distinct().where('user_id', '=', userId).orderBy('provider').execute(),
      this.deps.staff.log.list({ targetId: userId, limit: 50 }),
    ]);
    return {
      account,
      memberships: memberships.map((m) => ({ tenantId: m.tenant_id, name: m.name, role: m.role })),
      activeSessions: Number(sessions?.n ?? 0),
      providers: providers.map((p) => p.provider),
      activity,
    };
  }

  private async change(
    actor: StaffActor,
    userId: string,
    action: string,
    reason: string,
    apply: (q: Query) => Promise<void>,
  ): Promise<AccountDetail> {
    await this.row(userId);
    await this.deps.staff.tx(async (q) => {
      await apply(q);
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

  private async endAllSessions(q: Query, userId: string): Promise<void> {
    await q
      .updateTable('ew.sessions')
      .set({ revoked_at: this.now() })
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  /** Sign the person out everywhere, for example after a lost laptop. */
  async endSessions(actor: StaffActor, userId: string, reasonInput: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.manage');
    const reason = checkReason(reasonInput);
    return this.change(actor, userId, 'account.endSessions', reason, (q) => this.endAllSessions(q, userId));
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
    return this.change(actor, userId, 'account.resetTwoFactor', reason, async (q) => {
      await q.deleteFrom('ew.user_mfa').where('user_id', '=', userId).execute();
      await q.deleteFrom('ew.mfa_challenges').where('user_id', '=', userId).execute();
      await this.endAllSessions(q, userId);
    });
  }

  /** Lock an account (abuse, a compromised account): no sign-in of any kind, every session ends. */
  async lock(actor: StaffActor, userId: string, reasonInput: string, code: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.lock');
    const reason = checkReason(reasonInput);
    if ((await this.row(userId)).disabled_at !== null) throw new DomainError('CONFLICT', 'This account is locked already');
    await this.deps.staff.confirmCode(actor.staff.id, code);
    return this.change(actor, userId, 'account.lock', reason, async (q) => {
      await q.updateTable('ew.users').set({ disabled_at: this.now() }).where('id', '=', userId).execute();
      await this.endAllSessions(q, userId);
    });
  }

  async unlock(actor: StaffActor, userId: string, reasonInput: string): Promise<AccountDetail> {
    requireCapability(actor.staff.roles, 'accounts.lock');
    const reason = checkReason(reasonInput);
    if ((await this.row(userId)).disabled_at === null) throw new DomainError('CONFLICT', 'This account is not locked');
    return this.change(actor, userId, 'account.unlock', reason, async (q) => {
      await q
        .updateTable('ew.users')
        .set({ disabled_at: null, failed_sign_ins: 0, sign_in_locked_until: null })
        .where('id', '=', userId)
        .execute();
    });
  }

  /** The workspace's members, for choosing a new owner. Only staff who may change owners see it. */
  async members(actor: StaffActor, tenantId: string): Promise<{ userId: string; name: string; email: string; role: string }[]> {
    requireCapability(actor.staff.roles, 'clients.ownership');
    if (!isUuid(tenantId)) throw new DomainError('NOT_FOUND', 'No such workspace');
    return (
      await this.deps.db.systemDb
        .selectFrom('ew.memberships as m')
        .innerJoin('ew.users as u', 'u.id', 'm.user_id')
        .select(['m.user_id', 'u.display_name', 'u.email', 'm.role'])
        .where('m.tenant_id', '=', tenantId)
        .orderBy(sql`m.role = 'owner'`, 'desc')
        .orderBy('u.display_name')
        .execute()
    ).map((r) => ({ userId: r.user_id, name: r.display_name, email: r.email, role: r.role }));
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
    const owners = await this.deps.staff.tx(async (q) => {
      // The membership hooks queue permission changes under the workspace's row-level security.
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(q);
      const rows = await q
        .selectFrom('ew.memberships as m')
        .innerJoin('ew.users as u', 'u.id', 'm.user_id')
        .select(['m.user_id', 'm.role', 'u.email', 'u.display_name'])
        .where('m.tenant_id', '=', tenantId)
        .forUpdate('m')
        .execute();
      const to = rows.find((r) => r.user_id === input.userId);
      if (!to) throw new DomainError('NOT_FOUND', 'That person is not a member of this workspace');
      const changes: { userId: string; from: Role; to: Role }[] = [];
      if (to.role !== 'owner') changes.push({ userId: to.user_id, from: to.role, to: 'owner' });
      if (input.demoteOthers)
        for (const r of rows)
          if (r.role === 'owner' && r.user_id !== to.user_id) changes.push({ userId: r.user_id, from: 'owner', to: 'admin' });
      if (changes.length === 0) throw new DomainError('CONFLICT', 'That person is the only owner already');
      for (const ch of changes) {
        await q
          .updateTable('ew.memberships')
          .set({ role: ch.to })
          .where('tenant_id', '=', tenantId)
          .where('user_id', '=', ch.userId)
          .execute();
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
