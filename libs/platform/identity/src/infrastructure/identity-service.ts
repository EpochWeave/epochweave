import { hash, verify } from '@node-rs/argon2';
import type { PoolClient } from 'pg';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, randomToken, sha256, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { assertRoleChange, canManageMembers, checkPassword, normalizeEmail, type Role } from '../domain/policy';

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

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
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
      await c.query("INSERT INTO ew.memberships (tenant_id, user_id, role) VALUES ($1, $2, 'owner')", [tenantId, user.id]);
      const s = await this.newSession(c, user);
      return { ...s, tenantId };
    });
  }

  async signIn(emailInput: string, password: string): Promise<{ session: Session; token: string }> {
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
          await c.query<{ id: string; email: string; display_name: string; password_hash: string | null; disabled_at: Date | null }>(
            'SELECT id, email, display_name, password_hash, disabled_at FROM ew.users WHERE email = $1',
            [email],
          )
        ).rows[0],
    );
    if (!row || row.password_hash === null || row.disabled_at !== null) {
      dummyHash ??= hash('not-a-real-password-for-timing', ARGON);
      await verify(await dummyHash, password).catch(() => false);
      throw fail;
    }
    if (!(await verify(row.password_hash, password))) throw fail;
    const user: User = { id: row.id, email: row.email, displayName: row.display_name };
    return this.global((c) => this.newSession(c, user));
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

  /** Invite someone by email. The token is returned once, for the invitation link. */
  async invite(
    tenantId: string,
    actorId: string,
    emailInput: string,
    role: Exclude<Role, 'owner'>,
  ): Promise<{ invitationId: string; token: string; expiresAt: string }> {
    const actorRole = await this.roleIn(tenantId, actorId);
    if (!canManageMembers(actorRole)) throw new DomainError('FORBIDDEN', 'Only owners and admins can invite people');
    const email = normalizeEmail(emailInput);
    const token = randomToken(32);
    const id = uuidv7();
    const expires = new Date(this.clock.now().getTime() + INVITE_DAYS * 86_400_000).toISOString();
    await this.db.withTenant(tenantId, (c) =>
      c.query('INSERT INTO ew.invitations (id, tenant_id, email, role, token_hash, invited_by, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [
        id,
        tenantId,
        email,
        role,
        sha256(token),
        actorId,
        expires,
      ]),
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
      await c.query(
        'INSERT INTO ew.memberships (tenant_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, user_id) DO NOTHING',
        [inv.tenant_id, user.id, inv.role],
      );
    });
    return (
      (await this.workspaces(user.id)).find((m) => m.tenantId === inv.tenant_id) ?? {
        tenantId: inv.tenant_id,
        workspaceName: '',
        role: inv.role,
      }
    );
  }

  /** Change a member's role (or remove them with `to` undefined). A workspace always keeps an owner. */
  async setRole(tenantId: string, actorId: string, userId: string, to: Role | undefined): Promise<void> {
    const actorRole = await this.roleIn(tenantId, actorId);
    await this.global(async (c) => {
      const rows = (
        await c.query<{ user_id: string; role: Role }>('SELECT user_id, role FROM ew.memberships WHERE tenant_id = $1 FOR UPDATE', [
          tenantId,
        ])
      ).rows;
      const from = rows.find((r) => r.user_id === userId)?.role;
      if (from === undefined) throw new DomainError('NOT_FOUND', 'That person is not a member of this workspace');
      assertRoleChange(actorRole, from, to);
      if (from === 'owner' && to !== 'owner' && rows.filter((r) => r.role === 'owner').length === 1) {
        throw new DomainError('CONFLICT', 'A workspace needs at least one owner; make someone else owner first');
      }
      if (to === undefined) await c.query('DELETE FROM ew.memberships WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId]);
      else await c.query('UPDATE ew.memberships SET role = $3 WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId, to]);
    });
  }
}
