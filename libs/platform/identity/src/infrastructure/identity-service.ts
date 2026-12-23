import { hash, verify } from '@node-rs/argon2';
import type { PoolClient } from 'pg';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, randomToken, sha256, systemClock, uuidv7, type Clock } from '@ew/shared/utils';
import { checkPassword, normalizeEmail, OWNER_ROLE, type Role } from '../domain/policy';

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
}
