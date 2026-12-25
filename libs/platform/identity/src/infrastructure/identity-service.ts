import { randomInt } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import type { PoolClient } from 'pg';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, randomToken, sha256, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { checkPassword, normalizeEmail, OWNER_ROLE, type Role } from '../domain/policy';
import { newTotpSecret, totpUri, verifyTotp } from '../domain/totp';

export interface User {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
}

export interface Session {
  readonly user: User;
  readonly sessionId: string;
  readonly expiresAt: string;
}

export interface Membership {
  readonly tenantId: string;
  readonly workspaceName: string;
  readonly role: Role;
}

/**
 * Called inside identity's own transactions, so whatever they write commits or rolls back with
 * the change. Access control uses them to create a workspace's roles and to follow memberships.
 */
export interface IdentityHooks {
  workspaceCreated?(c: PoolClient, tenantId: string, ownerId: string): Promise<void>;
  membershipChanged?(c: PoolClient, change: { tenantId: string; userId: string; from?: Role; to?: Role }): Promise<void>;
  agentChanged?(c: PoolClient, change: { tenantId: string; agentId: string; from?: Role; to?: Role }): Promise<void>;
}

export interface Agent {
  readonly id: string;
  readonly tenantId: string;
  /** The person the agent acts for. */
  readonly userId: string;
  readonly name: string;
  readonly role: Role;
  readonly createdAt: string;
  readonly expiresAt?: string;
  readonly lastUsedAt?: string;
}

/** Agent tokens start with this, so a token's kind is clear without a lookup. */
export const AGENT_TOKEN_PREFIX = 'ewa_';

interface AgentRow {
  id: string;
  tenant_id: string;
  user_id: string;
  name: string;
  role: string;
  created_at: Date;
  expires_at: Date | null;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

const toAgent = (r: AgentRow): Agent => ({
  id: r.id,
  tenantId: r.tenant_id,
  userId: r.user_id,
  name: r.name,
  role: r.role,
  createdAt: new Date(r.created_at).toISOString(),
  ...(r.expires_at ? { expiresAt: new Date(r.expires_at).toISOString() } : {}),
  ...(r.last_used_at ? { lastUsedAt: new Date(r.last_used_at).toISOString() } : {}),
});

/** A foreign-key or check failure on the role column means the workspace has no such role. */
function unknownRole(e: unknown, role: string): unknown {
  const code = (e as { code?: string }).code;
  return code === '23503' || code === '23514'
    ? new DomainError('VALIDATION_FAILED', `This workspace has no role "${role}"`, { field: 'role' })
    : e;
}

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const RESET_MINUTES = 60;
const MFA_CHALLENGE_MINUTES = 10;
const MFA_ATTEMPTS = 5;
/** Wrong passwords in a row before password sign-in to the account pauses, and for how long. */
const SIGN_IN_ATTEMPTS = 10;
const SIGN_IN_LOCK_MINUTES = 15;
/** A recovery code: ten letters and digits people can read out, in two groups. */
function recoveryCode(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 10; i++) out += alphabet[randomInt(alphabet.length)] ?? 'a';
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}
const normalizeRecovery = (code: string): string => code.toLowerCase().replace(/[^a-z0-9]/g, '');
const SESSION_DAYS = 14;
const INVITE_DAYS = 7;
// Verified when the email is unknown, so a wrong email and a wrong password take the same time.
let dummyHash: Promise<string> | undefined;

/**
 * Users, workspaces, memberships, invitations and sessions. Tokens are random, returned once and
 * stored only as SHA-256 hashes; passwords are stored as Argon2id hashes.
 */
export class IdentityService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock = systemClock,
    private readonly hooks: IdentityHooks = {},
    /** Seals two-factor secrets at rest; without it two-factor sign-in cannot be turned on. */
    private readonly secrets?: { seal(plaintext: string, context: string): string; open(sealed: string, context: string): string },
  ) {}

  private async global<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.db.app.connect();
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

  private async newSession(c: PoolClient, user: User): Promise<{ session: Session; token: string }> {
    const token = randomToken(32);
    const now = this.clock.now();
    const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
    const id = uuidv7();
    await c.query('INSERT INTO ew.sessions (id, user_id, token_hash, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)', [
      id,
      user.id,
      sha256(token),
      now.toISOString(),
      expires.toISOString(),
    ]);
    return { token, session: { user, sessionId: id, expiresAt: expires.toISOString() } };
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
    const displayName = input.displayName.trim();
    const workspaceName = input.workspaceName.trim();
    if (displayName.length < 1 || displayName.length > 120)
      throw new DomainError('VALIDATION_FAILED', 'Enter your name (up to 120 characters)', { field: 'displayName' });
    if (workspaceName.length < 1 || workspaceName.length > 200)
      throw new DomainError('VALIDATION_FAILED', 'Enter a workspace name (up to 200 characters)', { field: 'workspaceName' });
    const passwordHash = await hash(input.password, ARGON);
    const tenantId = uuidv7();
    await this.db.provisionTenant(tenantId, workspaceName);
    const user: User = { id: uuidv7(), email, displayName };
    return this.global(async (c) => {
      try {
        await c.query('INSERT INTO ew.users (id, email, display_name, password_hash) VALUES ($1, $2, $3, $4)', [
          user.id,
          email,
          displayName,
          passwordHash,
        ]);
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw new DomainError('CONFLICT', 'An account with this email already exists; sign in instead');
        throw e;
      }
      await this.hooks.workspaceCreated?.(c, tenantId, user.id);
      await c.query('INSERT INTO ew.memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)', [tenantId, user.id, OWNER_ROLE]);
      await this.hooks.membershipChanged?.(c, { tenantId, userId: user.id, to: OWNER_ROLE });
      const s = await this.newSession(c, user);
      return { ...s, tenantId };
    });
  }

  /**
   * Sign in with email and password. With two-factor sign-in on, no session yet: a challenge the
   * person answers with a code (`completeMfa`).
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
    const row = await this.global(
      async (c) =>
        (
          await c.query<{
            id: string;
            email: string;
            display_name: string;
            password_hash: string | null;
            disabled_at: Date | null;
            sign_in_locked_until: Date | null;
          }>('SELECT id, email, display_name, password_hash, disabled_at, sign_in_locked_until FROM ew.users WHERE email = $1', [email])
        ).rows[0],
    );
    if (!row || row.password_hash === null || row.disabled_at !== null) {
      dummyHash ??= hash('not-a-real-password-for-timing', ARGON);
      await verify(await dummyHash, password).catch(() => false);
      throw fail;
    }
    if (row.sign_in_locked_until !== null && new Date(row.sign_in_locked_until) > this.clock.now())
      throw new DomainError(
        'RATE_LIMITED',
        `Too many wrong passwords; try again in ${String(SIGN_IN_LOCK_MINUTES)} minutes or reset your password`,
      );
    if (!(await verify(row.password_hash, password))) {
      await this.noteFailedSignIn(row.id);
      throw fail;
    }
    await this.global((c) =>
      c.query('UPDATE ew.users SET failed_sign_ins = 0, sign_in_locked_until = NULL WHERE id = $1 AND failed_sign_ins > 0', [row.id]),
    );
    const user: User = { id: row.id, email: row.email, displayName: row.display_name };
    return this.global(async (c) => {
      const mfa = (await c.query<{ enabled_at: Date | null }>('SELECT enabled_at FROM ew.user_mfa WHERE user_id = $1', [user.id])).rows[0];
      if (mfa?.enabled_at) {
        const challenge = randomToken(32);
        await c.query('INSERT INTO ew.mfa_challenges (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
          sha256(challenge),
          user.id,
          new Date(this.clock.now().getTime() + MFA_CHALLENGE_MINUTES * 60_000).toISOString(),
        ]);
        return { mfaRequired: true as const, challenge };
      }
      return this.newSession(c, user);
    });
  }

  private async noteFailedSignIn(userId: string): Promise<void> {
    const lockedUntil = new Date(this.clock.now().getTime() + SIGN_IN_LOCK_MINUTES * 60_000).toISOString();
    await this.global((c) =>
      c.query(
        `UPDATE ew.users SET
           sign_in_locked_until = CASE WHEN failed_sign_ins + 1 >= $2 THEN $3::timestamptz ELSE sign_in_locked_until END,
           failed_sign_ins = CASE WHEN failed_sign_ins + 1 >= $2 THEN 0 ELSE failed_sign_ins + 1 END
         WHERE id = $1`,
        [userId, SIGN_IN_ATTEMPTS, lockedUntil],
      ),
    );
  }

  /** The session for a bearer token, or UNAUTHENTICATED. */
  async authenticate(token: string): Promise<Session> {
    const row = await this.global(
      async (c) =>
        (
          await c.query<{
            id: string;
            expires_at: Date;
            revoked_at: Date | null;
            user_id: string;
            email: string;
            display_name: string;
            disabled_at: Date | null;
          }>(
            'SELECT s.id, s.expires_at, s.revoked_at, u.id AS user_id, u.email, u.display_name, u.disabled_at FROM ew.sessions s JOIN ew.users u ON u.id = s.user_id WHERE s.token_hash = $1',
            [sha256(token)],
          )
        ).rows[0],
    );
    if (!row || row.revoked_at !== null || row.disabled_at !== null || new Date(row.expires_at) <= this.clock.now()) {
      throw new DomainError('UNAUTHENTICATED', 'Your session has ended; sign in again');
    }
    return {
      sessionId: row.id,
      expiresAt: new Date(row.expires_at).toISOString(),
      user: { id: row.user_id, email: row.email, displayName: row.display_name },
    };
  }

  async signOut(token: string): Promise<void> {
    await this.global((c) =>
      c.query('UPDATE ew.sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL', [
        sha256(token),
        this.clock.now().toISOString(),
      ]),
    );
  }

  async workspaces(userId: string): Promise<Membership[]> {
    return this.global(async (c) =>
      (
        await c.query<{ tenant_id: string; name: string; role: Role }>(
          'SELECT m.tenant_id, t.name, m.role FROM ew.memberships m JOIN ew.tenants t ON t.id = m.tenant_id WHERE m.user_id = $1 ORDER BY t.name',
          [userId],
        )
      ).rows.map((r) => ({ tenantId: r.tenant_id, workspaceName: r.name, role: r.role })),
    );
  }

  /** The user's role in a workspace, or FORBIDDEN when they are not a member. */
  async roleIn(tenantId: string, userId: string): Promise<Role> {
    const role = await this.global(
      async (c) =>
        (await c.query<{ role: Role }>('SELECT role FROM ew.memberships WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId])).rows[0]
          ?.role,
    );
    if (role === undefined) throw new DomainError('FORBIDDEN', 'You are not a member of this workspace');
    return role;
  }

  /**
   * Invite someone by email with a role of the workspace. The token is returned once, for the
   * invitation link. Callers decide who may invite (see the members commands).
   */
  async invite(
    tenantId: string,
    invitedBy: string,
    emailInput: string,
    role: Role,
  ): Promise<{ invitationId: string; token: string; expiresAt: string }> {
    const email = normalizeEmail(emailInput);
    const token = randomToken(32);
    const id = uuidv7();
    const expires = new Date(this.clock.now().getTime() + INVITE_DAYS * 86_400_000).toISOString();
    await this.db.withTenant(tenantId, (c) =>
      c
        .query(
          'INSERT INTO ew.invitations (id, tenant_id, email, role, token_hash, invited_by, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [id, tenantId, email, role, sha256(token), invitedBy, expires],
        )
        .catch((e: unknown) => {
          throw unknownRole(e, role);
        }),
    );
    return { invitationId: id, token, expiresAt: expires };
  }

  /** Accept an invitation as the signed-in user, whose email must match it. */
  async acceptInvitation(token: string, user: User): Promise<Membership> {
    const inv = await this.global(
      async (c) =>
        (
          await c.query<{ id: string; tenant_id: string; email: string; role: Role; expires_at: Date; accepted_at: Date | null }>(
            'SELECT * FROM ew.invitation_by_token($1)',
            [sha256(token)],
          )
        ).rows[0],
    );
    if (!inv || inv.accepted_at !== null || new Date(inv.expires_at) <= this.clock.now())
      throw new DomainError('NOT_FOUND', 'This invitation is not valid any more');
    if (inv.email !== user.email) throw new DomainError('FORBIDDEN', 'This invitation was sent to a different email address');
    await this.db.withTenant(inv.tenant_id, async (c) => {
      await c.query('UPDATE ew.invitations SET accepted_at = $2 WHERE id = $1', [inv.id, this.clock.now().toISOString()]);
      const added = await c.query(
        'INSERT INTO ew.memberships (tenant_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, user_id) DO NOTHING',
        [inv.tenant_id, user.id, inv.role],
      );
      if (added.rowCount === 1) await this.hooks.membershipChanged?.(c, { tenantId: inv.tenant_id, userId: user.id, to: inv.role });
    });
    return (
      (await this.workspaces(user.id)).find((m) => m.tenantId === inv.tenant_id) ?? {
        tenantId: inv.tenant_id,
        workspaceName: '',
        role: inv.role,
      }
    );
  }

  /** Members of a workspace with their roles. */
  async members(tenantId: string): Promise<{ user: User; role: Role }[]> {
    return this.global(async (c) =>
      (
        await c.query<{ id: string; email: string; display_name: string; role: Role }>(
          'SELECT u.id, u.email, u.display_name, m.role FROM ew.memberships m JOIN ew.users u ON u.id = m.user_id WHERE m.tenant_id = $1 ORDER BY u.display_name, u.email',
          [tenantId],
        )
      ).rows.map((r) => ({ user: { id: r.id, email: r.email, displayName: r.display_name }, role: r.role })),
    );
  }

  /**
   * Change a member's role (or remove them with `to` undefined). Callers decide who may do this;
   * identity keeps the one invariant: a workspace always keeps an owner.
   */
  async setRole(tenantId: string, userId: string, to: Role | undefined): Promise<{ from: Role }> {
    return this.global(async (c) => {
      const rows = (
        await c.query<{ user_id: string; role: Role }>('SELECT user_id, role FROM ew.memberships WHERE tenant_id = $1 FOR UPDATE', [
          tenantId,
        ])
      ).rows;
      const from = rows.find((r) => r.user_id === userId)?.role;
      if (from === undefined) throw new DomainError('NOT_FOUND', 'That person is not a member of this workspace');
      if (from === to) return { from };
      if (from === OWNER_ROLE && rows.filter((r) => r.role === OWNER_ROLE).length === 1) {
        throw new DomainError('CONFLICT', 'A workspace needs at least one owner; make someone else owner first');
      }
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      if (to === undefined) await c.query('DELETE FROM ew.memberships WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId]);
      else {
        await c
          .query('UPDATE ew.memberships SET role = $3 WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId, to])
          .catch((e: unknown) => {
            throw unknownRole(e, to);
          });
      }
      await this.hooks.membershipChanged?.(c, { tenantId, userId, from, ...(to !== undefined ? { to } : {}) });
      return { from };
    });
  }

  /** Create an agent acting for `userId` with a role of the workspace. The token is returned once. */
  async createAgent(input: {
    tenantId: string;
    userId: string;
    name: string;
    role: Role;
    expiresAt?: string;
  }): Promise<{ agent: Agent; token: string }> {
    const name = input.name.trim();
    if (name.length < 1 || name.length > 80)
      throw new DomainError('VALIDATION_FAILED', 'Name the agent (up to 80 characters)', { field: 'name' });
    if (input.expiresAt !== undefined && new Date(input.expiresAt) <= this.clock.now())
      throw new DomainError('VALIDATION_FAILED', 'The expiry must be in the future', { field: 'expiresAt' });
    await this.roleIn(input.tenantId, input.userId);
    const token = `${AGENT_TOKEN_PREFIX}${randomToken(32)}`;
    const id = uuidv7();
    const row = await this.global(async (c) => {
      const r = (
        await c
          .query<AgentRow>(
            'INSERT INTO ew.agents (id, tenant_id, user_id, name, role, token_hash, created_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
            [id, input.tenantId, input.userId, name, input.role, sha256(token), this.clock.now().toISOString(), input.expiresAt ?? null],
          )
          .catch((e: unknown) => {
            throw unknownRole(e, input.role);
          })
      ).rows[0];
      await this.hooks.agentChanged?.(c, { tenantId: input.tenantId, agentId: id, to: input.role });
      return r;
    });
    if (!row) throw new Error('agent insert returned nothing');
    return { agent: toAgent(row), token };
  }

  /**
   * The agent for a token, or UNAUTHENTICATED. An agent stops working when it is revoked or
   * expires, and when its person leaves the workspace or is disabled.
   */
  async authenticateAgent(token: string): Promise<Agent> {
    const fail = new DomainError('UNAUTHENTICATED', 'This agent token is not valid');
    if (!token.startsWith(AGENT_TOKEN_PREFIX)) throw fail;
    const row = await this.global(async (c) => {
      const r = (
        await c.query<AgentRow & { member: boolean; disabled_at: Date | null }>(
          `SELECT a.*, u.disabled_at, EXISTS (SELECT 1 FROM ew.memberships m WHERE m.tenant_id = a.tenant_id AND m.user_id = a.user_id) AS member
           FROM ew.agents a JOIN ew.users u ON u.id = a.user_id WHERE a.token_hash = $1`,
          [sha256(token)],
        )
      ).rows[0];
      if (r && r.revoked_at === null && (!r.last_used_at || this.clock.now().getTime() - new Date(r.last_used_at).getTime() > 60_000)) {
        await c.query('UPDATE ew.agents SET last_used_at = $2 WHERE id = $1', [r.id, this.clock.now().toISOString()]);
      }
      return r;
    });
    if (!row || row.revoked_at !== null || row.disabled_at !== null || !row.member) throw fail;
    if (row.expires_at !== null && new Date(row.expires_at) <= this.clock.now()) throw fail;
    return toAgent(row);
  }

  /** Agents of a workspace that are not revoked; only one person's when `userId` is given. */
  async agents(tenantId: string, userId?: string): Promise<Agent[]> {
    return this.global(async (c) =>
      (
        await c.query<AgentRow>(
          'SELECT * FROM ew.agents WHERE tenant_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR user_id = $2) ORDER BY created_at',
          [tenantId, userId ?? null],
        )
      ).rows.map(toAgent),
    );
  }

  /** Revoke an agent; its token stops working at once. */
  async revokeAgent(tenantId: string, agentId: string): Promise<void> {
    await this.global(async (c) => {
      const r = (
        await c.query<{ role: string }>(
          'UPDATE ew.agents SET revoked_at = $3 WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING role',
          [tenantId, agentId, this.clock.now().toISOString()],
        )
      ).rows[0];
      if (!r) throw new DomainError('NOT_FOUND', 'No such agent');
      await this.hooks.agentChanged?.(c, { tenantId, agentId, from: r.role });
    });
  }

  // --- Your account (ADR 0027) ---------------------------------------------------------------

  /** The account with what secures it: whether it has a password, two-factor, linked providers. */
  async account(userId: string): Promise<{ user: User; hasPassword: boolean; mfa: boolean; providers: string[] }> {
    return this.global(async (c) => {
      const u = (
        await c.query<{ id: string; email: string; display_name: string; password_hash: string | null }>(
          'SELECT id, email, display_name, password_hash FROM ew.users WHERE id = $1',
          [userId],
        )
      ).rows[0];
      if (!u) throw new DomainError('NOT_FOUND', 'No such account');
      const mfa = (await c.query<{ enabled_at: Date | null }>('SELECT enabled_at FROM ew.user_mfa WHERE user_id = $1', [userId])).rows[0];
      const ids = (
        await c.query<{ provider: string }>('SELECT provider FROM ew.user_identities WHERE user_id = $1 ORDER BY provider', [userId])
      ).rows;
      return {
        user: { id: u.id, email: u.email, displayName: u.display_name },
        hasPassword: u.password_hash !== null,
        mfa: mfa?.enabled_at != null,
        providers: ids.map((x) => x.provider),
      };
    });
  }

  async setDisplayName(userId: string, name: string): Promise<User> {
    const displayName = name.trim();
    if (displayName.length < 1 || displayName.length > 120)
      throw new DomainError('VALIDATION_FAILED', 'Enter your name (up to 120 characters)', { field: 'displayName' });
    return this.global(async (c) => {
      const r = (
        await c.query<{ id: string; email: string }>('UPDATE ew.users SET display_name = $2 WHERE id = $1 RETURNING id, email', [
          userId,
          displayName,
        ])
      ).rows[0];
      if (!r) throw new DomainError('NOT_FOUND', 'No such account');
      return { id: r.id, email: r.email, displayName };
    });
  }

  /**
   * Change the password: the current one is asked, and other sessions end. An account without a
   * password (signed on by a provider) sets one with a reset link, which proves the email.
   */
  async changePassword(userId: string, current: string, next: string, keepSession?: string): Promise<void> {
    const row = await this.global(
      async (c) =>
        (
          await c.query<{ email: string; password_hash: string | null }>('SELECT email, password_hash FROM ew.users WHERE id = $1', [
            userId,
          ])
        ).rows[0],
    );
    if (!row) throw new DomainError('NOT_FOUND', 'No such account');
    if (row.password_hash === null)
      throw new DomainError('CONFLICT', 'This account has no password yet; set one with a reset link', { field: 'current' });
    if (!(await verify(row.password_hash, current)))
      throw new DomainError('VALIDATION_FAILED', 'The current password is not right', { field: 'current' });
    checkPassword(next, row.email);
    const passwordHash = await hash(next, ARGON);
    await this.global(async (c) => {
      await c.query('UPDATE ew.users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
      await this.endSessions(c, userId, keepSession);
    });
  }

  private async endSessions(c: PoolClient, userId: string, keep?: string): Promise<void> {
    await c.query('UPDATE ew.sessions SET revoked_at = $3 WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id <> $2)', [
      userId,
      keep ?? null,
      this.clock.now().toISOString(),
    ]);
  }

  /** Where the account is signed in now. */
  async sessions(userId: string): Promise<{ id: string; createdAt: string; expiresAt: string; userAgent?: string; lastSeenAt?: string }[]> {
    return this.global(async (c) =>
      (
        await c.query<{ id: string; created_at: Date; expires_at: Date; user_agent: string | null; last_seen_at: Date | null }>(
          'SELECT id, created_at, expires_at, user_agent, last_seen_at FROM ew.sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > $2 ORDER BY created_at DESC',
          [userId, this.clock.now().toISOString()],
        )
      ).rows.map((r) => ({
        id: r.id,
        createdAt: new Date(r.created_at).toISOString(),
        expiresAt: new Date(r.expires_at).toISOString(),
        ...(r.user_agent !== null ? { userAgent: r.user_agent } : {}),
        ...(r.last_seen_at !== null ? { lastSeenAt: new Date(r.last_seen_at).toISOString() } : {}),
      })),
    );
  }

  /** End one session of the account, or every one but `keep`. */
  async endSession(userId: string, sessionId: string): Promise<void> {
    await this.global(async (c) => {
      const r = await c.query('UPDATE ew.sessions SET revoked_at = $3 WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL', [
        userId,
        sessionId,
        this.clock.now().toISOString(),
      ]);
      if ((r.rowCount ?? 0) === 0) throw new DomainError('NOT_FOUND', 'No such session');
    });
  }

  async endOtherSessions(userId: string, keep: string): Promise<void> {
    await this.global((c) => this.endSessions(c, userId, keep));
  }

  /** Note the browser a session runs in, once, when it is first used. */
  async noteSession(sessionId: string, userAgent: string | undefined): Promise<void> {
    await this.global((c) =>
      c.query('UPDATE ew.sessions SET user_agent = coalesce(user_agent, $2), last_seen_at = $3 WHERE id = $1', [
        sessionId,
        userAgent?.slice(0, 300) ?? null,
        this.clock.now().toISOString(),
      ]),
    );
  }

  // --- Password reset ------------------------------------------------------------------------

  /**
   * A reset token for the account with this email, to send by email; undefined when there is no
   * such account. Callers answer the same either way.
   */
  async requestPasswordReset(emailInput: string): Promise<{ token: string; user: User } | undefined> {
    let email: string;
    try {
      email = normalizeEmail(emailInput);
    } catch {
      return undefined;
    }
    return this.global(async (c) => {
      const u = (
        await c.query<{ id: string; email: string; display_name: string; disabled_at: Date | null }>(
          'SELECT id, email, display_name, disabled_at FROM ew.users WHERE email = $1',
          [email],
        )
      ).rows[0];
      if (!u || u.disabled_at !== null) return undefined;
      const token = randomToken(32);
      const now = this.clock.now();
      await c.query('INSERT INTO ew.password_resets (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)', [
        sha256(token),
        u.id,
        now.toISOString(),
        new Date(now.getTime() + RESET_MINUTES * 60_000).toISOString(),
      ]);
      return { token, user: { id: u.id, email: u.email, displayName: u.display_name } };
    });
  }

  /** Set a new password with a reset token: it works once, within the hour, and ends every session. */
  async resetPassword(token: string, password: string): Promise<void> {
    const fail = new DomainError('VALIDATION_FAILED', 'This reset link is not valid any more; ask for a new one', { field: 'token' });
    const row = await this.global(
      async (c) =>
        (
          await c.query<{ user_id: string; expires_at: Date; used_at: Date | null; email: string }>(
            'SELECT r.user_id, r.expires_at, r.used_at, u.email FROM ew.password_resets r JOIN ew.users u ON u.id = r.user_id WHERE r.token_hash = $1',
            [sha256(token)],
          )
        ).rows[0],
    );
    if (!row || row.used_at !== null || new Date(row.expires_at) <= this.clock.now()) throw fail;
    checkPassword(password, row.email);
    const passwordHash = await hash(password, ARGON);
    await this.global(async (c) => {
      const used = await c.query('UPDATE ew.password_resets SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL', [
        sha256(token),
        this.clock.now().toISOString(),
      ]);
      if ((used.rowCount ?? 0) === 0) throw fail;
      await c.query('UPDATE ew.users SET password_hash = $2, failed_sign_ins = 0, sign_in_locked_until = NULL WHERE id = $1', [
        row.user_id,
        passwordHash,
      ]);
      await this.endSessions(c, row.user_id);
    });
  }

  // --- Two-factor sign-in --------------------------------------------------------------------

  private sealer(): NonNullable<IdentityService['secrets']> {
    if (!this.secrets)
      throw new DomainError('NOT_CONFIGURED', 'Two-factor sign-in needs the platform’s secret keys (SECRETS_KEYS) to be set');
    return this.secrets;
  }

  /** Start setting up two-factor sign-in: a new secret, pending until a code confirms it. */
  async beginMfa(userId: string): Promise<{ secret: string; uri: string }> {
    const box = this.sealer();
    return this.global(async (c) => {
      const u = (await c.query<{ email: string }>('SELECT email FROM ew.users WHERE id = $1', [userId])).rows[0];
      if (!u) throw new DomainError('NOT_FOUND', 'No such account');
      const on = (await c.query<{ enabled_at: Date | null }>('SELECT enabled_at FROM ew.user_mfa WHERE user_id = $1', [userId])).rows[0];
      if (on?.enabled_at) throw new DomainError('CONFLICT', 'Two-factor sign-in is already on');
      const secret = newTotpSecret();
      await c.query(
        `INSERT INTO ew.user_mfa (user_id, secret_sealed) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET secret_sealed = EXCLUDED.secret_sealed, enabled_at = NULL, last_step = 0, recovery_hashes = '{}'`,
        [userId, box.seal(secret, `user/${userId}/totp`)],
      );
      return { secret, uri: totpUri(secret, u.email) };
    });
  }

  /** Confirm setup with a code: two-factor goes on, and ten recovery codes are shown once. */
  async enableMfa(userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    const box = this.sealer();
    return this.global(async (c) => {
      const m = (
        await c.query<{ secret_sealed: string; enabled_at: Date | null }>(
          'SELECT secret_sealed, enabled_at FROM ew.user_mfa WHERE user_id = $1 FOR UPDATE',
          [userId],
        )
      ).rows[0];
      if (!m) throw new DomainError('CONFLICT', 'Start setting up two-factor sign-in first');
      if (m.enabled_at) throw new DomainError('CONFLICT', 'Two-factor sign-in is already on');
      const step = verifyTotp(box.open(m.secret_sealed, `user/${userId}/totp`), code, this.clock.now());
      if (step === undefined)
        throw new DomainError('VALIDATION_FAILED', 'That code is not right; check the time on your phone and try again', { field: 'code' });
      const codes = Array.from({ length: 10 }, () => recoveryCode());
      await c.query('UPDATE ew.user_mfa SET enabled_at = $2, last_step = $3, recovery_hashes = $4 WHERE user_id = $1', [
        userId,
        this.clock.now().toISOString(),
        step,
        codes.map((x) => sha256(normalizeRecovery(x))),
      ]);
      return { recoveryCodes: codes };
    });
  }

  /** Turn two-factor sign-in off: the password and a code (or a recovery code) are asked. */
  async disableMfa(userId: string, password: string, code: string): Promise<void> {
    const row = await this.global(
      async (c) => (await c.query<{ password_hash: string | null }>('SELECT password_hash FROM ew.users WHERE id = $1', [userId])).rows[0],
    );
    if (row?.password_hash == null || !(await verify(row.password_hash, password)))
      throw new DomainError('VALIDATION_FAILED', 'The password is not right', { field: 'password' });
    await this.global(async (c) => {
      if (!(await this.useCode(c, userId, code))) throw new DomainError('VALIDATION_FAILED', 'That code is not right', { field: 'code' });
      await c.query('DELETE FROM ew.user_mfa WHERE user_id = $1', [userId]);
    });
  }

  /** Check a code or a recovery code for the account; a code or recovery code works once. */
  private async useCode(c: PoolClient, userId: string, code: string): Promise<boolean> {
    const m = (
      await c.query<{ secret_sealed: string; enabled_at: Date | null; last_step: string; recovery_hashes: string[] }>(
        'SELECT secret_sealed, enabled_at, last_step, recovery_hashes FROM ew.user_mfa WHERE user_id = $1 FOR UPDATE',
        [userId],
      )
    ).rows[0];
    if (!m?.enabled_at) return false;
    const box = this.sealer();
    const step = verifyTotp(box.open(m.secret_sealed, `user/${userId}/totp`), code, this.clock.now());
    if (step !== undefined) {
      if (step <= Number(m.last_step)) return false;
      await c.query('UPDATE ew.user_mfa SET last_step = $2 WHERE user_id = $1', [userId, step]);
      return true;
    }
    const h = sha256(normalizeRecovery(code));
    if (!m.recovery_hashes.includes(h)) return false;
    await c.query('UPDATE ew.user_mfa SET recovery_hashes = array_remove(recovery_hashes, $2) WHERE user_id = $1', [userId, h]);
    return true;
  }

  /** Answer a sign-in challenge with a code or a recovery code; five wrong answers end it. */
  async completeMfa(challenge: string, code: string): Promise<{ session: Session; token: string }> {
    return this.global(async (c) => {
      const ch = (
        await c.query<{ user_id: string; expires_at: Date; attempts: number }>(
          'SELECT user_id, expires_at, attempts FROM ew.mfa_challenges WHERE token_hash = $1 FOR UPDATE',
          [sha256(challenge)],
        )
      ).rows[0];
      if (!ch || new Date(ch.expires_at) <= this.clock.now() || ch.attempts >= MFA_ATTEMPTS)
        throw new DomainError('UNAUTHENTICATED', 'This sign-in has ended; sign in again');
      if (!(await this.useCode(c, ch.user_id, code))) {
        // Counted in this transaction, which commits: the wrong answer is refused after it.
        await c.query('UPDATE ew.mfa_challenges SET attempts = attempts + 1 WHERE token_hash = $1', [sha256(challenge)]);
        return undefined;
      }
      await c.query('DELETE FROM ew.mfa_challenges WHERE token_hash = $1', [sha256(challenge)]);
      const u = (
        await c.query<{ id: string; email: string; display_name: string }>('SELECT id, email, display_name FROM ew.users WHERE id = $1', [
          ch.user_id,
        ])
      ).rows[0];
      if (!u) throw new DomainError('UNAUTHENTICATED', 'This sign-in has ended; sign in again');
      return this.newSession(c, { id: u.id, email: u.email, displayName: u.display_name });
    }).then((out) => {
      if (!out) throw new DomainError('VALIDATION_FAILED', 'That code is not right', { field: 'code' });
      return out;
    });
  }

  // --- Single sign-on ------------------------------------------------------------------------

  /**
   * Sign in a person a sign-on provider vouched for: by the provider's subject; on first use by a
   * verified email (linking that account), else a new account without a password. Two-factor is
   * the provider's job here.
   */
  async signInExternal(
    input: {
      provider: string;
      subject: string;
      email: string | undefined;
      emailVerified: boolean;
      name: string | undefined;
    },
    options: { allowNewAccounts?: boolean } = {},
  ): Promise<{ session: Session; token: string; created: boolean }> {
    return this.global(async (c) => {
      const linked = (
        await c.query<{ id: string; email: string; display_name: string; disabled_at: Date | null }>(
          'SELECT u.id, u.email, u.display_name, u.disabled_at FROM ew.user_identities i JOIN ew.users u ON u.id = i.user_id WHERE i.provider = $1 AND i.subject = $2',
          [input.provider, input.subject],
        )
      ).rows[0];
      if (linked) {
        if (linked.disabled_at !== null) throw new DomainError('UNAUTHENTICATED', 'This account is turned off');
        return { ...(await this.newSession(c, { id: linked.id, email: linked.email, displayName: linked.display_name })), created: false };
      }
      if (input.email === undefined || !input.emailVerified)
        throw new DomainError('UNAUTHENTICATED', 'The provider did not confirm an email address for this account');
      const email = normalizeEmail(input.email);
      const existing = (
        await c.query<{ id: string; email: string; display_name: string; disabled_at: Date | null }>(
          'SELECT id, email, display_name, disabled_at FROM ew.users WHERE email = $1',
          [email],
        )
      ).rows[0];
      let user: User;
      let created = false;
      if (existing) {
        if (existing.disabled_at !== null) throw new DomainError('UNAUTHENTICATED', 'This account is turned off');
        user = { id: existing.id, email: existing.email, displayName: existing.display_name };
      } else {
        if (options.allowNewAccounts === false)
          throw new DomainError('FEATURE_OFF', 'Sign-up is closed for now; only existing accounts can sign in');
        const displayName = (input.name?.trim() || email.split('@')[0] || email).slice(0, 120);
        user = { id: uuidv7(), email, displayName };
        await c.query('INSERT INTO ew.users (id, email, display_name, password_hash) VALUES ($1, $2, $3, NULL)', [
          user.id,
          email,
          displayName,
        ]);
        created = true;
      }
      await c.query('INSERT INTO ew.user_identities (provider, subject, user_id, email) VALUES ($1, $2, $3, $4)', [
        input.provider,
        input.subject,
        user.id,
        email,
      ]);
      return { ...(await this.newSession(c, user)), created };
    });
  }

  /** Create another workspace for a signed-in person, who owns it. */
  async createWorkspace(user: User | { readonly id: string }, name: string, tenantId: string = uuidv7()): Promise<Membership> {
    const workspaceName = name.trim();
    if (workspaceName.length < 1 || workspaceName.length > 200)
      throw new DomainError('VALIDATION_FAILED', 'Enter a workspace name (up to 200 characters)', { field: 'workspaceName' });
    await this.db.provisionTenant(tenantId, workspaceName);
    await this.global(async (c) => {
      await this.hooks.workspaceCreated?.(c, tenantId, user.id);
      await c.query('INSERT INTO ew.memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)', [tenantId, user.id, OWNER_ROLE]);
      await this.hooks.membershipChanged?.(c, { tenantId, userId: user.id, to: OWNER_ROLE });
    });
    return { tenantId, workspaceName, role: OWNER_ROLE };
  }
}
