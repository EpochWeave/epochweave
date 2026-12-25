import { hash, verify } from '@node-rs/argon2';
import type { Pool, PoolClient } from 'pg';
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

interface StaffRow {
  id: string;
  email: string;
  name: string;
  roles: string[];
  status: 'invited' | 'active' | 'suspended';
  password_hash: string | null;
  totp_sealed: string | null;
  totp_enabled_at: Date | null;
  totp_last_step: string;
  failed_attempts: number;
  locked_until: Date | null;
  created_at: Date;
  last_sign_in_at: Date | null;
}

const toMember = (r: StaffRow): StaffMember => ({
  id: r.id,
  email: r.email,
  name: r.name,
  roles: r.roles as StaffRole[],
  status: r.status,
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
 * Uses the owner connection: staff tables are not visible to the customer runtime role.
 */
export class StaffService {
  readonly log: StaffLog;

  constructor(
    private readonly owner: Pool,
    private readonly secrets: Sealer | undefined,
    private readonly clock: Clock = systemClock,
  ) {
    this.log = new StaffLog(owner);
  }

  private sealer(): Sealer {
    if (!this.secrets)
      throw new DomainError('NOT_CONFIGURED', 'Staff two-factor needs the platform’s secret keys (SECRETS_KEYS) to be set');
    return this.secrets;
  }

  private now(): Date {
    return this.clock.now();
  }

  /** Run fn in one transaction on the owner connection. */
  async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.owner.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  /** Append to the action log inside a transaction, stamped with the service's clock. */
  async record(c: PoolClient, entry: LogInput): Promise<void> {
    await this.log.append(c, entry, this.now());
  }

  private async row(c: PoolClient | Pool, id: string, lock = false): Promise<StaffRow> {
    const r = (await c.query<StaffRow>(`SELECT * FROM ew.staff WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0];
    if (!r) throw new DomainError('NOT_FOUND', 'No such staff member');
    return r;
  }

  private async newInvite(c: PoolClient, staffId: string): Promise<string> {
    const token = randomToken();
    const now = this.now();
    // Older links for the same person stop working.
    await c.query('UPDATE ew.staff_invites SET used_at = $2 WHERE staff_id = $1 AND used_at IS NULL', [staffId, now.toISOString()]);
    await c.query('INSERT INTO ew.staff_invites (token_hash, staff_id, created_at, expires_at) VALUES ($1, $2, $3, $4)', [
      sha256(token),
      staffId,
      now.toISOString(),
      new Date(now.getTime() + STAFF_LIMITS.inviteHours * 3_600_000).toISOString(),
    ]);
    return token;
  }

  // --- Accounts -------------------------------------------------------------------------------

  /**
   * The first owner, made on the server by the operator (no one is signed in). Refused once any
   * owner exists, so the command cannot be used to add a second way in.
   */
  async createFirstOwner(input: { email: string; name: string }): Promise<{ staff: StaffMember; inviteToken: string }> {
    const email = normalizeEmail(input.email);
    return this.tx(async (c) => {
      await c.query('LOCK TABLE ew.staff IN EXCLUSIVE MODE');
      const owners = (await c.query("SELECT 1 FROM ew.staff WHERE 'owner' = ANY(roles) AND status <> 'suspended'")).rowCount ?? 0;
      if (owners > 0) throw new DomainError('CONFLICT', 'An owner already exists; owners invite other staff from the console');
      const id = uuidv7();
      const r = (
        await c.query<StaffRow>("INSERT INTO ew.staff (id, email, name, roles) VALUES ($1, $2, $3, ARRAY['owner']) RETURNING *", [
          id,
          email,
          input.name.trim() || email,
        ])
      ).rows[0];
      if (!r) throw new Error('insert returned nothing');
      const inviteToken = await this.newInvite(c, id);
      await this.record(c, {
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
    return this.tx(async (c) => {
      const id = uuidv7();
      let r: StaffRow | undefined;
      try {
        r = (
          await c.query<StaffRow>('INSERT INTO ew.staff (id, email, name, roles, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *', [
            id,
            email,
            input.name.trim() || email,
            roles,
            actor.staff.id,
          ])
        ).rows[0];
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw new DomainError('CONFLICT', 'Someone on the staff already has this email', { field: 'email' });
        throw e;
      }
      if (!r) throw new Error('insert returned nothing');
      const inviteToken = await this.newInvite(c, id);
      await this.record(c, {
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
    return (await this.owner.query<StaffRow>('SELECT * FROM ew.staff ORDER BY created_at')).rows.map(toMember);
  }

  /** Owners keep at least one other active owner before they can be demoted or suspended. */
  private async keepAnOwner(c: PoolClient, target: StaffRow, nextRoles: readonly string[], nextStatus: string): Promise<void> {
    const losesOwner =
      target.roles.includes('owner') && target.status === 'active' && (!nextRoles.includes('owner') || nextStatus !== 'active');
    if (!losesOwner) return;
    const others =
      (await c.query("SELECT 1 FROM ew.staff WHERE id <> $1 AND 'owner' = ANY(roles) AND status = 'active'", [target.id])).rowCount ?? 0;
    if (others === 0) throw new DomainError('CONFLICT', 'The console needs at least one active owner');
  }

  async setRoles(actor: StaffActor, staffId: string, rolesInput: readonly string[], reasonInput: string): Promise<StaffMember> {
    requireCapability(actor.staff.roles, 'staff.manage');
    const roles = parseRoles(rolesInput);
    const reason = checkReason(reasonInput);
    if (staffId === actor.staff.id) throw new DomainError('FORBIDDEN', 'Ask another owner to change your own roles');
    return this.tx(async (c) => {
      const t = await this.row(c, staffId, true);
      await this.keepAnOwner(c, t, roles, t.status);
      const r = (await c.query<StaffRow>('UPDATE ew.staff SET roles = $2 WHERE id = $1 RETURNING *', [staffId, roles])).rows[0];
      if (!r) throw new Error('update returned nothing');
      await this.record(c, {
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
    return this.tx(async (c) => {
      const t = await this.row(c, staffId, true);
      await this.keepAnOwner(c, t, t.roles, 'suspended');
      const r = (await c.query<StaffRow>("UPDATE ew.staff SET status = 'suspended' WHERE id = $1 RETURNING *", [staffId])).rows[0];
      if (!r) throw new Error('update returned nothing');
      await this.endSessions(c, staffId);
      await this.record(c, {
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
    return this.tx(async (c) => {
      await this.row(c, staffId, true);
      const r = (
        await c.query<StaffRow>(
          `UPDATE ew.staff SET status = 'invited', password_hash = NULL, totp_sealed = NULL, totp_enabled_at = NULL,
             totp_last_step = 0, failed_attempts = 0, locked_until = NULL WHERE id = $1 RETURNING *`,
          [staffId],
        )
      ).rows[0];
      if (!r) throw new Error('update returned nothing');
      await this.endSessions(c, staffId);
      const inviteToken = await this.newInvite(c, staffId);
      await this.record(c, { staffId: actor.staff.id, action, targetType: 'staff', targetId: staffId, reason, ip: actor.ip ?? null });
      return { staff: toMember(r), inviteToken };
    });
  }

  // --- Invites: set a password and enrol two-factor ------------------------------------------

  private async openInvite(c: PoolClient, token: string): Promise<StaffRow> {
    const inv = (
      await c.query<{ staff_id: string; expires_at: Date; used_at: Date | null }>(
        'SELECT staff_id, expires_at, used_at FROM ew.staff_invites WHERE token_hash = $1 FOR UPDATE',
        [sha256(token)],
      )
    ).rows[0];
    if (!inv || inv.used_at !== null || new Date(inv.expires_at) <= this.now())
      throw new DomainError('NOT_FOUND', 'This link has expired or was already used; ask an owner for a new one');
    const s = await this.row(c, inv.staff_id, true);
    if (s.status !== 'invited') throw new DomainError('NOT_FOUND', 'This link has expired or was already used; ask an owner for a new one');
    return s;
  }

  /** The invite's details and an authenticator secret to scan (the same one until it is used). */
  async inviteDetails(token: string): Promise<{ email: string; name: string; secret: string; uri: string }> {
    const box = this.sealer();
    return this.tx(async (c) => {
      const s = await this.openInvite(c, token);
      let secret: string;
      if (s.totp_sealed) secret = box.open(s.totp_sealed, `staff/${s.id}/totp`);
      else {
        secret = newTotpSecret();
        await c.query('UPDATE ew.staff SET totp_sealed = $2 WHERE id = $1', [s.id, box.seal(secret, `staff/${s.id}/totp`)]);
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
    const prepared = await this.tx(async (c) => {
      const s = await this.openInvite(c, token);
      checkPassword(input.password, s.email);
      if (!s.totp_sealed) throw new DomainError('CONFLICT', 'Open the link again to get your authenticator key');
      const step = verifyTotp(box.open(s.totp_sealed, `staff/${s.id}/totp`), input.code, this.now());
      if (step === undefined)
        throw new DomainError('VALIDATION_FAILED', 'That code is not right; check the time on your phone and try again', { field: 'code' });
      return { id: s.id, step };
    });
    const passwordHash = await hash(input.password, ARGON);
    return this.tx(async (c) => {
      const s = await this.openInvite(c, token);
      await c.query('UPDATE ew.staff_invites SET used_at = $2 WHERE token_hash = $1', [sha256(token), this.now().toISOString()]);
      await c.query(
        `UPDATE ew.staff SET status = 'active', password_hash = $2, totp_enabled_at = $3, totp_last_step = $4, failed_attempts = 0, locked_until = NULL
         WHERE id = $1`,
        [s.id, passwordHash, this.now().toISOString(), prepared.step],
      );
      await this.record(c, {
        staffId: s.id,
        action: 'staff.acceptInvite',
        targetType: 'staff',
        targetId: s.id,
        reason: 'Set a password and two-factor',
        ip: meta.ip ?? null,
      });
      return this.startSession(c, s.id, meta);
    });
  }

  // --- Sign-in ---------------------------------------------------------------------------------

  private async fail(staffId: string): Promise<void> {
    await this.owner.query(
      `UPDATE ew.staff SET failed_attempts = failed_attempts + 1,
         locked_until = CASE WHEN failed_attempts + 1 >= $2 THEN $3::timestamptz ELSE locked_until END
       WHERE id = $1`,
      [staffId, STAFF_LIMITS.attempts, new Date(this.now().getTime() + STAFF_LIMITS.lockMinutes * 60_000).toISOString()],
    );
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
    const s = (await this.owner.query<StaffRow>('SELECT * FROM ew.staff WHERE email = $1', [email])).rows[0];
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
    await this.owner.query('INSERT INTO ew.staff_challenges (token_hash, staff_id, expires_at) VALUES ($1, $2, $3)', [
      sha256(challenge),
      s.id,
      new Date(this.now().getTime() + STAFF_LIMITS.challengeMinutes * 60_000).toISOString(),
    ]);
    return { challenge };
  }

  /** Step two: the authenticator code. */
  async verifySignIn(
    challenge: string,
    code: string,
    meta: { ip?: string; userAgent?: string } = {},
  ): Promise<{ token: string; session: StaffSession }> {
    const box = this.sealer();
    const outcome = await this.tx(async (c) => {
      const ch = (
        await c.query<{ staff_id: string; expires_at: Date; attempts: number; used_at: Date | null }>(
          'SELECT staff_id, expires_at, attempts, used_at FROM ew.staff_challenges WHERE token_hash = $1 FOR UPDATE',
          [sha256(challenge)],
        )
      ).rows[0];
      if (!ch || ch.used_at !== null || new Date(ch.expires_at) <= this.now() || ch.attempts >= STAFF_LIMITS.attempts)
        throw new DomainError('UNAUTHENTICATED', 'Sign in again');
      const s = await this.row(c, ch.staff_id, true);
      if (s.status !== 'active' || !s.totp_sealed || this.locked(s)) throw new DomainError('UNAUTHENTICATED', 'Sign in again');
      const step = verifyTotp(box.open(s.totp_sealed, `staff/${s.id}/totp`), code, this.now());
      if (step === undefined || step <= Number(s.totp_last_step)) {
        await c.query('UPDATE ew.staff_challenges SET attempts = attempts + 1 WHERE token_hash = $1', [sha256(challenge)]);
        return { ok: false as const, staffId: s.id };
      }
      await c.query('UPDATE ew.staff_challenges SET used_at = $2 WHERE token_hash = $1', [sha256(challenge), this.now().toISOString()]);
      await c.query(
        'UPDATE ew.staff SET totp_last_step = $2, failed_attempts = 0, locked_until = NULL, last_sign_in_at = $3 WHERE id = $1',
        [s.id, step, this.now().toISOString()],
      );
      await this.record(c, {
        staffId: s.id,
        action: 'staff.signIn',
        targetType: 'staff',
        targetId: s.id,
        reason: 'Signed in',
        ip: meta.ip ?? null,
      });
      return { ok: true as const, session: await this.startSession(c, s.id, meta) };
    });
    if (!outcome.ok) {
      await this.fail(outcome.staffId);
      throw new DomainError('VALIDATION_FAILED', 'That code is not right', { field: 'code' });
    }
    return outcome.session;
  }

  private async startSession(
    c: PoolClient,
    staffId: string,
    meta: { ip?: string; userAgent?: string },
  ): Promise<{ token: string; session: StaffSession }> {
    const token = STAFF_TOKEN_PREFIX + randomToken();
    const now = this.now();
    const id = uuidv7();
    const expires = new Date(now.getTime() + STAFF_LIMITS.absoluteHours * 3_600_000);
    await c.query(
      `INSERT INTO ew.staff_sessions (id, token_hash, staff_id, created_at, last_seen_at, expires_at, ip, user_agent)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7)`,
      [id, sha256(token), staffId, now.toISOString(), expires.toISOString(), meta.ip ?? null, meta.userAgent?.slice(0, 300) ?? null],
    );
    const s = await this.row(c, staffId);
    return { token, session: { staff: toMember(s), sessionId: id, expiresAt: expires.toISOString() } };
  }

  /** The session behind a token, or UNAUTHENTICATED. Each use moves the idle deadline. */
  async authenticate(token: string): Promise<StaffSession> {
    if (!token.startsWith(STAFF_TOKEN_PREFIX)) throw new DomainError('UNAUTHENTICATED', 'Sign in to the console');
    const now = this.now();
    const r = (
      await this.owner.query<StaffRow & { session_id: string; last_seen_at: Date; expires_at: Date; ended_at: Date | null }>(
        `SELECT s.*, x.id AS session_id, x.last_seen_at, x.expires_at, x.ended_at
         FROM ew.staff_sessions x JOIN ew.staff s ON s.id = x.staff_id WHERE x.token_hash = $1`,
        [sha256(token)],
      )
    ).rows[0];
    const idleUntil = r ? new Date(new Date(r.last_seen_at).getTime() + STAFF_LIMITS.idleMinutes * 60_000) : now;
    if (!r || r.ended_at !== null || new Date(r.expires_at) <= now || idleUntil <= now || r.status !== 'active')
      throw new DomainError('UNAUTHENTICATED', 'Your console session ended; sign in again');
    if (now.getTime() - new Date(r.last_seen_at).getTime() > 30_000)
      await this.owner.query('UPDATE ew.staff_sessions SET last_seen_at = $2 WHERE id = $1', [r.session_id, now.toISOString()]);
    return { staff: toMember(r), sessionId: r.session_id, expiresAt: new Date(r.expires_at).toISOString() };
  }

  async signOut(token: string): Promise<void> {
    await this.owner.query('UPDATE ew.staff_sessions SET ended_at = $2 WHERE token_hash = $1 AND ended_at IS NULL', [
      sha256(token),
      this.now().toISOString(),
    ]);
  }

  private async endSessions(c: PoolClient, staffId: string): Promise<void> {
    await c.query('UPDATE ew.staff_sessions SET ended_at = $2 WHERE staff_id = $1 AND ended_at IS NULL', [
      staffId,
      this.now().toISOString(),
    ]);
  }

  /**
   * A fresh authenticator code for a sensitive action. A code works once, so a code seen over
   * someone's shoulder for one action cannot be reused for another.
   */
  async confirmCode(staffId: string, code: string): Promise<void> {
    const box = this.sealer();
    const ok = await this.tx(async (c) => {
      const s = await this.row(c, staffId, true);
      if (!s.totp_sealed || s.status !== 'active') return false;
      const step = verifyTotp(box.open(s.totp_sealed, `staff/${s.id}/totp`), code, this.now());
      if (step === undefined || step <= Number(s.totp_last_step)) return false;
      await c.query('UPDATE ew.staff SET totp_last_step = $2 WHERE id = $1', [s.id, step]);
      return true;
    });
    if (!ok) throw new DomainError('VALIDATION_FAILED', 'Enter a new code from your authenticator app to confirm', { field: 'code' });
  }
}
