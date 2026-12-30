import { hash, verify } from '@node-rs/argon2';
import { DomainError, uuidv7 } from '@ew/shared/utils';
import { checkPassword, normalizeEmail, OWNER_ROLE } from '../../domain/policy';
import {
  ARGON,
  isUniqueViolation,
  LIMITS,
  timingDummy,
  toUser,
  validName,
  type IdentityContext,
  type Membership,
  type Session,
  type User,
} from './context';
import type { Memberships } from './memberships';
import type { Sessions } from './sessions';
import type { TwoFactor } from './two-factor';

export interface AccountInfo {
  readonly user: User;
  readonly hasPassword: boolean;
  readonly mfa: boolean;
  readonly providers: string[];
}

/** Accounts: sign-up, password sign-in with its pause after repeated failures, profile, workspaces. */
export class Accounts {
  constructor(
    private readonly ctx: IdentityContext,
    private readonly sessions: Sessions,
    private readonly memberships: Memberships,
    private readonly twoFactor: TwoFactor,
  ) {}

  private get db() {
    return this.ctx.db;
  }

  private now(): Date {
    return this.ctx.clock.now();
  }

  /** Create an account and its first workspace; the new user owns it. */
  async signUp(input: {
    email: string;
    password: string;
    displayName: string;
    workspaceName: string;
  }): Promise<{ session: Session; token: string; tenantId: string }> {
    const email = normalizeEmail(input.email);
    checkPassword(input.password, email);
    const displayName = validName(input.displayName, 120, 'Enter your name (up to 120 characters)', 'displayName');
    const workspaceName = validName(input.workspaceName, 200, 'Enter a workspace name (up to 200 characters)', 'workspaceName');
    const taken = new DomainError('CONFLICT', 'An account with this email already exists; sign in instead');
    if (await this.db.appDb.selectFrom('ew.users').select('id').where('email', '=', email).executeTakeFirst()) throw taken;
    const passwordHash = await hash(input.password, ARGON);
    const tenantId = uuidv7();
    const user: User = { id: uuidv7(), email, displayName };
    return this.inNewWorkspace(tenantId, workspaceName, () =>
      this.db.appTx(async (q) => {
        await q
          .insertInto('ew.users')
          .values({ id: user.id, email, display_name: displayName, password_hash: passwordHash })
          .execute()
          .catch((e: unknown) => {
            // Someone took it since it was looked up.
            throw isUniqueViolation(e) ? taken : e;
          });
        await this.memberships.addOwner(q, tenantId, user.id);
        return { ...(await this.sessions.start(q, user)), tenantId };
      }),
    );
  }

  /** Make a workspace and give it to someone; when that fails, no workspace without an owner stays behind. */
  private async inNewWorkspace<T>(tenantId: string, name: string, give: () => Promise<T>): Promise<T> {
    await this.db.provisionTenant(tenantId, name);
    try {
      return await give();
    } catch (e) {
      await this.db.dropTenant(tenantId).catch(() => undefined);
      throw e;
    }
  }

  /**
   * Join a workspace from an invitation without an account yet: the login is made for the address
   * the invitation was sent to, with the role it gives. The invitation is the permission, so this
   * works when public sign-up is off. Someone who already has an account signs in and accepts.
   */
  async joinByInvitation(input: {
    token: string;
    displayName: string;
    password: string;
  }): Promise<{ session: Session; token: string; tenantId: string }> {
    const inv = await this.memberships.invitation(input.token);
    checkPassword(input.password, inv.email);
    const displayName = validName(input.displayName, 120, 'Enter your name (up to 120 characters)', 'displayName');
    const passwordHash = await hash(input.password, ARGON);
    const user: User = { id: uuidv7(), email: inv.email, displayName };
    await this.db.appTx(async (q) => {
      await q
        .insertInto('ew.users')
        .values({ id: user.id, email: inv.email, display_name: displayName, password_hash: passwordHash })
        .execute()
        .catch((e: unknown) => {
          if (isUniqueViolation(e))
            throw new DomainError('CONFLICT', 'You already have an account with this email; sign in to accept the invitation');
          throw e;
        });
    });
    const m = await this.memberships.accept(input.token, user);
    return this.db.appTx(async (q) => ({ ...(await this.sessions.start(q, user)), tenantId: m.tenantId }));
  }

  /**
   * Sign in with email and password. With two-factor sign-in on, no session yet: a challenge the
   * person answers with a code.
   */
  async signIn(
    emailInput: string,
    password: string,
  ): Promise<{ session: Session; token: string } | { mfaRequired: true; challenge: string }> {
    const fail = new DomainError('UNAUTHENTICATED', 'The email or password is not right');
    let email: string;
    try {
      email = normalizeEmail(emailInput);
    } catch {
      throw fail;
    }
    const row = await this.db.appDb
      .selectFrom('ew.users')
      .select(['id', 'email', 'display_name', 'password_hash', 'disabled_at', 'sign_in_locked_until'])
      .where('email', '=', email)
      .executeTakeFirst();
    if (!row || row.password_hash === null || row.disabled_at !== null) {
      await verify(await timingDummy(), password).catch(() => false);
      throw fail;
    }
    if (row.sign_in_locked_until !== null && new Date(row.sign_in_locked_until) > this.now())
      throw new DomainError(
        'RATE_LIMITED',
        `Too many wrong passwords; try again in ${String(LIMITS.signInLockMinutes)} minutes or reset your password`,
      );
    if (!(await verify(row.password_hash, password))) {
      await this.noteFailedSignIn(row.id);
      throw fail;
    }
    await this.db.appDb
      .updateTable('ew.users')
      .set({ failed_sign_ins: 0, sign_in_locked_until: null })
      .where('id', '=', row.id)
      .where('failed_sign_ins', '>', 0)
      .execute();
    return this.db.appTx(async (q) => {
      if (await this.twoFactor.isOn(q, row.id)) return { mfaRequired: true as const, challenge: await this.twoFactor.challenge(q, row.id) };
      return this.sessions.start(q, toUser(row));
    });
  }

  /** Every tenth wrong password in a row pauses password sign-in and starts the count again. */
  private async noteFailedSignIn(userId: string): Promise<void> {
    const lockedUntil = new Date(this.now().getTime() + LIMITS.signInLockMinutes * 60_000);
    await this.db.appDb
      .updateTable('ew.users')
      .set((eb) => {
        const reached = eb(eb('failed_sign_ins', '+', 1), '>=', LIMITS.signInAttempts);
        return {
          sign_in_locked_until: eb.case().when(reached).then(lockedUntil).else(eb.ref('sign_in_locked_until')).end(),
          failed_sign_ins: eb
            .case()
            .when(reached)
            .then(0)
            .else(eb('failed_sign_ins', '+', 1))
            .end(),
        };
      })
      .where('id', '=', userId)
      .execute();
  }

  /** The account with what secures it: whether it has a password, two-factor, linked providers. */
  async account(userId: string): Promise<AccountInfo> {
    return this.db.appTx(async (q) => {
      const u = await q
        .selectFrom('ew.users')
        .select(['id', 'email', 'display_name', 'password_hash'])
        .where('id', '=', userId)
        .executeTakeFirst();
      if (!u) throw new DomainError('NOT_FOUND', 'No such account');
      const providers = await q
        .selectFrom('ew.user_identities')
        .select('provider')
        .where('user_id', '=', userId)
        .orderBy('provider')
        .execute();
      return {
        user: toUser(u),
        hasPassword: u.password_hash !== null,
        mfa: await this.twoFactor.isOn(q, userId),
        providers: providers.map((x) => x.provider),
      };
    });
  }

  async setDisplayName(userId: string, name: string): Promise<User> {
    const displayName = validName(name, 120, 'Enter your name (up to 120 characters)', 'displayName');
    const r = await this.db.appDb
      .updateTable('ew.users')
      .set({ display_name: displayName })
      .where('id', '=', userId)
      .returning(['id', 'email', 'display_name'])
      .executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', 'No such account');
    return toUser(r);
  }

  /**
   * Change the password: the current one is asked, and other sessions end. An account without a
   * password (signed on by a provider) sets one with a reset link, which proves the email.
   */
  async changePassword(userId: string, current: string, next: string, keepSession?: string): Promise<void> {
    const row = await this.db.appDb.selectFrom('ew.users').select(['email', 'password_hash']).where('id', '=', userId).executeTakeFirst();
    if (!row) throw new DomainError('NOT_FOUND', 'No such account');
    if (row.password_hash === null)
      throw new DomainError('CONFLICT', 'This account has no password yet; set one with a reset link', { field: 'current' });
    if (!(await verify(row.password_hash, current)))
      throw new DomainError('VALIDATION_FAILED', 'The current password is not right', { field: 'current' });
    checkPassword(next, row.email);
    const passwordHash = await hash(next, ARGON);
    await this.db.appTx(async (q) => {
      await q.updateTable('ew.users').set({ password_hash: passwordHash }).where('id', '=', userId).execute();
      await this.sessions.endAll(q, userId, keepSession);
    });
  }

  /** Create another workspace for a signed-in person, who owns it. */
  async createWorkspace(user: User | { readonly id: string }, name: string, tenantId: string = uuidv7()): Promise<Membership> {
    const workspaceName = validName(name, 200, 'Enter a workspace name (up to 200 characters)', 'workspaceName');
    await this.inNewWorkspace(tenantId, workspaceName, () => this.db.appTx((q) => this.memberships.addOwner(q, tenantId, user.id)));
    return { tenantId, workspaceName, role: OWNER_ROLE };
  }
}
