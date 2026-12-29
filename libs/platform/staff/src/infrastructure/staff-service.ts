import { hash, verify } from '@node-rs/argon2';
import { sql } from 'kysely';
import type { PoolClient } from 'pg';
import type { Query, TableRow, TenantDatabase } from '@ew/platform/tenancy';
import { checkPassword, newTotpSecret, normalizeEmail, totpUri, verifyTotp } from '@ew/platform/identity';
import { DomainError, randomToken, sha256, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { checkReason, parseRoles, requireCapability, type StaffRole } from '../domain/roles';
import { StaffLog, type LogInput } from './staff-log';

export interface StaffMember {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly roles: readonly StaffRole[];
  readonly status: 'invited' | 'active' | 'suspended';
  readonly twoFactor: boolean;
  readonly createdAt: string;
  readonly lastSignInAt?: string;
}

export interface StaffSession {
  readonly staff: StaffMember;
  readonly sessionId: string;
  readonly expiresAt: string;
}

/** Who is acting, from where. Every write in the console names one. */
export interface StaffActor {
  readonly staff: StaffMember;
  readonly ip?: string | null;
}

export interface Sealer {
  seal(plaintext: string, context: string): string;
  open(sealed: string, context: string): string;
}

type StaffRow = TableRow<'ew.staff'>;

const toMember = (r: StaffRow): StaffMember => ({
  id: r.id,
  email: r.email,
  name: r.name,
  roles: r.roles as StaffRole[],
  status: r.status as StaffMember['status'],
  twoFactor: r.totp_enabled_at !== null,
  createdAt: new Date(r.created_at).toISOString(),
  ...(r.last_sign_in_at ? { lastSignInAt: new Date(r.last_sign_in_at).toISOString() } : {}),
});

/** Session and sign-in limits (ADR 0031). */
export const STAFF_LIMITS = {
  idleMinutes: 30,
  absoluteHours: 8,
  inviteHours: 24,
  challengeMinutes: 5,
  attempts: 5,
  lockMinutes: 15,
} as const;

/** Staff session tokens start with this; customer tokens never do. */
export const STAFF_TOKEN_PREFIX = 'ews_';

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const SIGN_IN_FAILED = (): DomainError => new DomainError('UNAUTHENTICATED', 'The email, password or code is not right');

/**
 * Staff accounts for the operator console (ADR 0031): invites, sign-in with a required
 * authenticator code, short sessions, fresh codes for sensitive actions, and staff management.
 * Uses the system connection: staff tables are not visible to the customer runtime role.
 */
export class StaffService {
  readonly log: StaffLog;

  constructor(
    private readonly db: TenantDatabase,
    private readonly secrets: Sealer | undefined,
    private readonly clock: Clock = systemClock,
  ) {
    this.log = new StaffLog(db.systemDb);
  }

  private sealer(): Sealer {
    if (!this.secrets)
      throw new DomainError('NOT_CONFIGURED', 'Staff two-factor needs the platform’s secret keys (SECRETS_KEYS) to be set');
    return this.secrets;
  }

  private now(): Date {
    return this.clock.now();
  }

  /** Run fn in one transaction on the system connection. */
  tx<T>(fn: (q: Query, client: PoolClient) => Promise<T>): Promise<T> {
    return this.db.systemTx(fn);
  }

  /** Append to the action log inside a transaction, stamped with the service's clock. */
  async record(q: Query, entry: LogInput): Promise<void> {
    await this.log.append(q, entry, this.now());
  }

  private async row(q: Query, id: string, lock = false): Promise<StaffRow> {
    const query = q.selectFrom('ew.staff').selectAll().where('id', '=', id);
    const r = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (!r) throw new DomainError('NOT_FOUND', 'No such staff member');
    return r;
  }

  private async newInvite(q: Query, staffId: string): Promise<string> {
    const token = randomToken();
    const now = this.now();
    // Older links for the same person stop working.
    await q.updateTable('ew.staff_invites').set({ used_at: now }).where('staff_id', '=', staffId).where('used_at', 'is', null).execute();
    await q
      .insertInto('ew.staff_invites')
      .values({
        token_hash: sha256(token),
        staff_id: staffId,
        created_at: now,
        expires_at: new Date(now.getTime() + STAFF_LIMITS.inviteHours * 3_600_000),
      })
      .execute();
    return token;
  }

  private ownersBesides = (q: Query, staffId: string | null, activeOnly: boolean) => {
    let query = q
      .selectFrom('ew.staff')
      .select('id')
      .where(sql<boolean>`'owner' = ANY(roles)`);
    query = activeOnly ? query.where('status', '=', 'active') : query.where('status', '<>', 'suspended');
    return (staffId === null ? query : query.where('id', '<>', staffId)).limit(1).executeTakeFirst();
  };

  // --- Accounts -------------------------------------------------------------------------------

  /**
   * The first owner, made on the server by the operator (no one is signed in). Refused once any
   * owner exists, so the command cannot be used to add a second way in.
   */
  async createFirstOwner(input: { email: string; name: string }): Promise<{ staff: StaffMember; inviteToken: string }> {
    const email = normalizeEmail(input.email);
    return this.tx(async (q) => {
      await sql`LOCK TABLE ew.staff IN EXCLUSIVE MODE`.execute(q);
      if (await this.ownersBesides(q, null, false))
        throw new DomainError('CONFLICT', 'An owner already exists; owners invite other staff from the console');
      const id = uuidv7();
      const r = await q
        .insertInto('ew.staff')
        .values({ id, email, name: input.name.trim() || email, roles: ['owner'] })
        .returningAll()
        .executeTakeFirstOrThrow();
      const inviteToken = await this.newInvite(q, id);
      await this.record(q, {
        staffId: null,
        action: 'staff.createFirstOwner',
        targetType: 'staff',
        targetId: id,
        reason: 'Server setup',
        detail: { email },
      });
      return { staff: toMember(r), inviteToken };
    });
  }

  async invite(
    actor: StaffActor,
    input: { email: string; name: string; roles: readonly string[]; reason: string },
  ): Promise<{ staff: StaffMember; inviteToken: string }> {
    requireCapability(actor.staff.roles, 'staff.manage');
    const email = normalizeEmail(input.email);
    const roles = parseRoles(input.roles);
    const reason = checkReason(input.reason);
    return this.tx(async (q) => {
      const id = uuidv7();
      const r = await q
        .insertInto('ew.staff')
        .values({ id, email, name: input.name.trim() || email, roles, created_by: actor.staff.id })
        .returningAll()
        .executeTakeFirstOrThrow()
        .catch((e: unknown) => {
          if ((e as { code?: string }).code === '23505')
            throw new DomainError('CONFLICT', 'Someone on the staff already has this email', { field: 'email' });
          throw e;
        });
      const inviteToken = await this.newInvite(q, id);
      await this.record(q, {
        staffId: actor.staff.id,
        action: 'staff.invite',
        targetType: 'staff',
        targetId: id,
        reason,
        detail: { email, roles },
        ip: actor.ip ?? null,
      });
      return { staff: toMember(r), inviteToken };
    });
  }

  async list(actor: StaffActor): Promise<StaffMember[]> {
    requireCapability(actor.staff.roles, 'staff.manage');
    return (await this.db.systemDb.selectFrom('ew.staff').selectAll().orderBy('created_at').execute()).map(toMember);
  }

  /** Owners keep at least one other active owner before they can be demoted or suspended. */
  private async keepAnOwner(q: Query, target: StaffRow, nextRoles: readonly string[], nextStatus: string): Promise<void> {
    const losesOwner =
      target.roles.includes('owner') && target.status === 'active' && (!nextRoles.includes('owner') || nextStatus !== 'active');
    if (losesOwner && !(await this.ownersBesides(q, target.id, true)))
      throw new DomainError('CONFLICT', 'The console needs at least one active owner');
  }

  async setRoles(actor: StaffActor, staffId: string, rolesInput: readonly string[], reasonInput: string): Promise<StaffMember> {
    requireCapability(actor.staff.roles, 'staff.manage');
    const roles = parseRoles(rolesInput);
    const reason = checkReason(reasonInput);
    if (staffId === actor.staff.id) throw new DomainError('FORBIDDEN', 'Ask another owner to change your own roles');
    return this.tx(async (q) => {
      const t = await this.row(q, staffId, true);
      await this.keepAnOwner(q, t, roles, t.status);
      const r = await q.updateTable('ew.staff').set({ roles }).where('id', '=', staffId).returningAll().executeTakeFirstOrThrow();
      await this.record(q, {
        staffId: actor.staff.id,
        action: 'staff.setRoles',
        targetType: 'staff',
        targetId: staffId,
        reason,
        detail: { from: t.roles, to: roles },
        ip: actor.ip ?? null,
      });
      return toMember(r);
    });
  }

  async suspend(actor: StaffActor, staffId: string, reasonInput: string): Promise<StaffMember> {
    requireCapability(actor.staff.roles, 'staff.manage');
    const reason = checkReason(reasonInput);
    if (staffId === actor.staff.id) throw new DomainError('FORBIDDEN', 'You cannot suspend yourself');
    return this.tx(async (q) => {
      const t = await this.row(q, staffId, true);
      await this.keepAnOwner(q, t, t.roles, 'suspended');
      const r = await q
        .updateTable('ew.staff')
        .set({ status: 'suspended' })
        .where('id', '=', staffId)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.endSessions(q, staffId);
      await this.record(q, {
        staffId: actor.staff.id,
        action: 'staff.suspend',
        targetType: 'staff',
        targetId: staffId,
        reason,
        ip: actor.ip ?? null,
      });
      return toMember(r);
    });
  }

  /** Restoring sends the person a new link: they set a password and enrol again. */
  async restore(actor: StaffActor, staffId: string, reasonInput: string): Promise<{ staff: StaffMember; inviteToken: string }> {
    return this.resetAccess(actor, staffId, reasonInput, 'staff.restore');
  }

  /** Two-factor reset: sessions end, the authenticator is forgotten, and a new link is made. */
  async resetTwoFactor(actor: StaffActor, staffId: string, reasonInput: string): Promise<{ staff: StaffMember; inviteToken: string }> {
    return this.resetAccess(actor, staffId, reasonInput, 'staff.resetTwoFactor');
  }

  private async resetAccess(
    actor: StaffActor,
    staffId: string,
    reasonInput: string,
    action: string,
  ): Promise<{ staff: StaffMember; inviteToken: string }> {
    requireCapability(actor.staff.roles, 'staff.manage');
    const reason = checkReason(reasonInput);
    if (staffId === actor.staff.id) throw new DomainError('FORBIDDEN', 'Ask another owner to do this for you');
    return this.tx(async (q) => {
      await this.row(q, staffId, true);
      const r = await q
        .updateTable('ew.staff')
        .set({
          status: 'invited',
          password_hash: null,
          totp_sealed: null,
          totp_enabled_at: null,
          totp_last_step: 0,
          failed_attempts: 0,
          locked_until: null,
        })
        .where('id', '=', staffId)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.endSessions(q, staffId);
      const inviteToken = await this.newInvite(q, staffId);
      await this.record(q, { staffId: actor.staff.id, action, targetType: 'staff', targetId: staffId, reason, ip: actor.ip ?? null });
      return { staff: toMember(r), inviteToken };
    });
  }

  // --- Invites: set a password and enrol two-factor ------------------------------------------

  private async openInvite(q: Query, token: string): Promise<StaffRow> {
    const inv = await q
      .selectFrom('ew.staff_invites')
      .select(['staff_id', 'expires_at', 'used_at'])
      .where('token_hash', '=', sha256(token))
      .forUpdate()
      .executeTakeFirst();
    const gone = (): DomainError => new DomainError('NOT_FOUND', 'This link has expired or was already used; ask an owner for a new one');
    if (!inv || inv.used_at !== null || new Date(inv.expires_at) <= this.now()) throw gone();
    const s = await this.row(q, inv.staff_id, true);
    if (s.status !== 'invited') throw gone();
    return s;
  }

  /** The invite's details and an authenticator secret to scan (the same one until it is used). */
  async inviteDetails(token: string): Promise<{ email: string; name: string; secret: string; uri: string }> {
    const box = this.sealer();
    return this.tx(async (q) => {
      const s = await this.openInvite(q, token);
      let secret: string;
      if (s.totp_sealed) secret = box.open(s.totp_sealed, `staff/${s.id}/totp`);
      else {
        secret = newTotpSecret();
        await q
          .updateTable('ew.staff')
          .set({ totp_sealed: box.seal(secret, `staff/${s.id}/totp`) })
          .where('id', '=', s.id)
          .execute();
      }
      return { email: s.email, name: s.name, secret, uri: totpUri(secret, s.email, 'EpochWeave console') };
    });
  }

  /** Set the password and confirm the authenticator with a code; the person is signed in. */
  async acceptInvite(
    token: string,
    input: { password: string; code: string },
    meta: { ip?: string; userAgent?: string } = {},
  ): Promise<{ token: string; session: StaffSession }> {
    const box = this.sealer();
    const prepared = await this.tx(async (q) => {
      const s = await this.openInvite(q, token);
      checkPassword(input.password, s.email);
      if (!s.totp_sealed) throw new DomainError('CONFLICT', 'Open the link again to get your authenticator key');
      const step = verifyTotp(box.open(s.totp_sealed, `staff/${s.id}/totp`), input.code, this.now());
      if (step === undefined)
        throw new DomainError('VALIDATION_FAILED', 'That code is not right; check the time on your phone and try again', { field: 'code' });
      return { id: s.id, step };
    });
    const passwordHash = await hash(input.password, ARGON);
    return this.tx(async (q) => {
      const s = await this.openInvite(q, token);
      await q.updateTable('ew.staff_invites').set({ used_at: this.now() }).where('token_hash', '=', sha256(token)).execute();
      await q
        .updateTable('ew.staff')
        .set({
          status: 'active',
          password_hash: passwordHash,
          totp_enabled_at: this.now(),
          totp_last_step: prepared.step,
          failed_attempts: 0,
          locked_until: null,
        })
        .where('id', '=', s.id)
        .execute();
      await this.record(q, {
        staffId: s.id,
        action: 'staff.acceptInvite',
        targetType: 'staff',
        targetId: s.id,
        reason: 'Set a password and two-factor',
        ip: meta.ip ?? null,
      });
      return this.startSession(q, s.id, meta);
    });
  }

  // --- Sign-in ---------------------------------------------------------------------------------

  private async fail(staffId: string): Promise<void> {
    const lockedUntil = new Date(this.now().getTime() + STAFF_LIMITS.lockMinutes * 60_000);
    await this.db.systemDb
      .updateTable('ew.staff')
      .set((eb) => ({
        failed_attempts: eb('failed_attempts', '+', 1),
        locked_until: eb
          .case()
          .when(eb('failed_attempts', '+', 1), '>=', STAFF_LIMITS.attempts)
          .then(lockedUntil)
          .else(eb.ref('locked_until'))
          .end(),
      }))
      .where('id', '=', staffId)
      .execute();
  }

  private locked(s: StaffRow): boolean {
    return s.locked_until !== null && new Date(s.locked_until) > this.now();
  }

  /** Step one: email and password. The answer is the same for every failure. */
  async signIn(emailInput: string, password: string): Promise<{ challenge: string }> {
    let email: string;
    try {
      email = normalizeEmail(emailInput);
    } catch {
      throw SIGN_IN_FAILED();
    }
    const s = await this.db.systemDb.selectFrom('ew.staff').selectAll().where('email', '=', email).executeTakeFirst();
    // Hash anyway, so a missing account takes as long as a wrong password.
    let ok = false;
    if (s?.password_hash) ok = await verify(s.password_hash, password);
    else await hash(password, ARGON);
    if (!s || s.status !== 'active' || s.totp_enabled_at === null) throw SIGN_IN_FAILED();
    if (this.locked(s)) throw new DomainError('RATE_LIMITED', 'Too many tries; wait 15 minutes and try again');
    if (!ok) {
      await this.fail(s.id);
      throw SIGN_IN_FAILED();
    }
    const challenge = randomToken();
    await this.db.systemDb
      .insertInto('ew.staff_challenges')
      .values({
        token_hash: sha256(challenge),
        staff_id: s.id,
        expires_at: new Date(this.now().getTime() + STAFF_LIMITS.challengeMinutes * 60_000),
      })
      .execute();
    return { challenge };
  }

  /** Step two: the authenticator code. */
  async verifySignIn(
    challenge: string,
    code: string,
    meta: { ip?: string; userAgent?: string } = {},
  ): Promise<{ token: string; session: StaffSession }> {
    const box = this.sealer();
    const challengeHash = sha256(challenge);
    const outcome = await this.tx(async (q) => {
      const ch = await q
        .selectFrom('ew.staff_challenges')
        .select(['staff_id', 'expires_at', 'attempts', 'used_at'])
        .where('token_hash', '=', challengeHash)
        .forUpdate()
        .executeTakeFirst();
      if (!ch || ch.used_at !== null || new Date(ch.expires_at) <= this.now() || ch.attempts >= STAFF_LIMITS.attempts)
        throw new DomainError('UNAUTHENTICATED', 'Sign in again');
      const s = await this.row(q, ch.staff_id, true);
      if (s.status !== 'active' || !s.totp_sealed || this.locked(s)) throw new DomainError('UNAUTHENTICATED', 'Sign in again');
      const step = verifyTotp(box.open(s.totp_sealed, `staff/${s.id}/totp`), code, this.now());
      if (step === undefined || step <= Number(s.totp_last_step)) {
        await q
          .updateTable('ew.staff_challenges')
          .set((eb) => ({ attempts: eb('attempts', '+', 1) }))
          .where('token_hash', '=', challengeHash)
          .execute();
        return { ok: false as const, staffId: s.id };
      }
      await q.updateTable('ew.staff_challenges').set({ used_at: this.now() }).where('token_hash', '=', challengeHash).execute();
      await q
        .updateTable('ew.staff')
        .set({ totp_last_step: step, failed_attempts: 0, locked_until: null, last_sign_in_at: this.now() })
        .where('id', '=', s.id)
        .execute();
      await this.record(q, {
        staffId: s.id,
        action: 'staff.signIn',
        targetType: 'staff',
        targetId: s.id,
        reason: 'Signed in',
        ip: meta.ip ?? null,
      });
      return { ok: true as const, session: await this.startSession(q, s.id, meta) };
    });
    if (!outcome.ok) {
      await this.fail(outcome.staffId);
      throw new DomainError('VALIDATION_FAILED', 'That code is not right', { field: 'code' });
    }
    return outcome.session;
  }

  private async startSession(
    q: Query,
    staffId: string,
    meta: { ip?: string; userAgent?: string },
  ): Promise<{ token: string; session: StaffSession }> {
    const token = STAFF_TOKEN_PREFIX + randomToken();
    const now = this.now();
    const id = uuidv7();
    const expires = new Date(now.getTime() + STAFF_LIMITS.absoluteHours * 3_600_000);
    await q
      .insertInto('ew.staff_sessions')
      .values({
        id,
        token_hash: sha256(token),
        staff_id: staffId,
        created_at: now,
        last_seen_at: now,
        expires_at: expires,
        ip: meta.ip ?? null,
        user_agent: meta.userAgent?.slice(0, 300) ?? null,
      })
      .execute();
    const s = await this.row(q, staffId);
    return { token, session: { staff: toMember(s), sessionId: id, expiresAt: expires.toISOString() } };
  }

  /** The session behind a token, or UNAUTHENTICATED. Each use moves the idle deadline. */
  async authenticate(token: string): Promise<StaffSession> {
    if (!token.startsWith(STAFF_TOKEN_PREFIX)) throw new DomainError('UNAUTHENTICATED', 'Sign in to the console');
    const now = this.now();
    const r = await this.db.systemDb
      .selectFrom('ew.staff_sessions as x')
      .innerJoin('ew.staff as s', 's.id', 'x.staff_id')
      .selectAll('s')
      .select(['x.id as session_id', 'x.last_seen_at', 'x.expires_at', 'x.ended_at'])
      .where('x.token_hash', '=', sha256(token))
      .executeTakeFirst();
    const idleUntil = r ? new Date(new Date(r.last_seen_at).getTime() + STAFF_LIMITS.idleMinutes * 60_000) : now;
    if (!r || r.ended_at !== null || new Date(r.expires_at) <= now || idleUntil <= now || r.status !== 'active')
      throw new DomainError('UNAUTHENTICATED', 'Your console session ended; sign in again');
    if (now.getTime() - new Date(r.last_seen_at).getTime() > 30_000)
      await this.db.systemDb.updateTable('ew.staff_sessions').set({ last_seen_at: now }).where('id', '=', r.session_id).execute();
    return { staff: toMember(r), sessionId: r.session_id, expiresAt: new Date(r.expires_at).toISOString() };
  }

  async signOut(token: string): Promise<void> {
    await this.db.systemDb
      .updateTable('ew.staff_sessions')
      .set({ ended_at: this.now() })
      .where('token_hash', '=', sha256(token))
      .where('ended_at', 'is', null)
      .execute();
  }

  private async endSessions(q: Query, staffId: string): Promise<void> {
    await q
      .updateTable('ew.staff_sessions')
      .set({ ended_at: this.now() })
      .where('staff_id', '=', staffId)
      .where('ended_at', 'is', null)
      .execute();
  }

  /**
   * A fresh authenticator code for a sensitive action. A code works once, so a code seen over
   * someone's shoulder for one action cannot be reused for another.
   */
  async confirmCode(staffId: string, code: string): Promise<void> {
    const box = this.sealer();
    const ok = await this.tx(async (q) => {
      const s = await this.row(q, staffId, true);
      if (!s.totp_sealed || s.status !== 'active') return false;
      const step = verifyTotp(box.open(s.totp_sealed, `staff/${s.id}/totp`), code, this.now());
      if (step === undefined || step <= Number(s.totp_last_step)) return false;
      await q.updateTable('ew.staff').set({ totp_last_step: step }).where('id', '=', s.id).execute();
      return true;
    });
    if (!ok) throw new DomainError('VALIDATION_FAILED', 'Enter a new code from your authenticator app to confirm', { field: 'code' });
  }
}
