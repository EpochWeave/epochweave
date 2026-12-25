import type { Query } from '@ew/platform/tenancy';
import { DomainError, randomToken, sha256, uuidv7 } from '@ew/shared/utils';
import { LIMITS, toUser, type IdentityContext, type Session, type User } from './context';

export interface SessionInfo {
  readonly id: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly userAgent?: string;
  readonly lastSeenAt?: string;
}

/** Sign-in sessions: opaque tokens, stored only as hashes, ending after fourteen days. */
export class Sessions {
  constructor(private readonly ctx: IdentityContext) {}

  private get db() {
    return this.ctx.db;
  }

  private now(): Date {
    return this.ctx.clock.now();
  }

  async start(q: Query, user: User): Promise<{ session: Session; token: string }> {
    const token = randomToken(32);
    const now = this.now();
    const expires = new Date(now.getTime() + LIMITS.sessionDays * 86_400_000);
    const id = uuidv7();
    await q
      .insertInto('ew.sessions')
      .values({ id, user_id: user.id, token_hash: sha256(token), created_at: now, expires_at: expires })
      .execute();
    return { token, session: { user, sessionId: id, expiresAt: expires.toISOString() } };
  }

  /** The session for a bearer token, or UNAUTHENTICATED. */
  async authenticate(token: string): Promise<Session> {
    const row = await this.db.appDb
      .selectFrom('ew.sessions as s')
      .innerJoin('ew.users as u', 'u.id', 's.user_id')
      .select(['s.id as session_id', 's.expires_at', 's.revoked_at', 'u.id', 'u.email', 'u.display_name', 'u.disabled_at'])
      .where('s.token_hash', '=', sha256(token))
      .executeTakeFirst();
    if (!row || row.revoked_at !== null || row.disabled_at !== null || new Date(row.expires_at) <= this.now())
      throw new DomainError('UNAUTHENTICATED', 'Your session has ended; sign in again');
    return { sessionId: row.session_id, expiresAt: new Date(row.expires_at).toISOString(), user: toUser(row) };
  }

  async signOut(token: string): Promise<void> {
    await this.db.appDb
      .updateTable('ew.sessions')
      .set({ revoked_at: this.now() })
      .where('token_hash', '=', sha256(token))
      .where('revoked_at', 'is', null)
      .execute();
  }

  /** End every open session of the account except `keep`. */
  async endAll(q: Query, userId: string, keep?: string): Promise<void> {
    let query = q.updateTable('ew.sessions').set({ revoked_at: this.now() }).where('user_id', '=', userId).where('revoked_at', 'is', null);
    if (keep !== undefined) query = query.where('id', '<>', keep);
    await query.execute();
  }

  /** Where the account is signed in now. */
  async list(userId: string): Promise<SessionInfo[]> {
    const rows = await this.db.appDb
      .selectFrom('ew.sessions')
      .select(['id', 'created_at', 'expires_at', 'user_agent', 'last_seen_at'])
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .where('expires_at', '>', this.now())
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map((r) => ({
      id: r.id,
      createdAt: new Date(r.created_at).toISOString(),
      expiresAt: new Date(r.expires_at).toISOString(),
      ...(r.user_agent !== null ? { userAgent: r.user_agent } : {}),
      ...(r.last_seen_at !== null ? { lastSeenAt: new Date(r.last_seen_at).toISOString() } : {}),
    }));
  }

  async end(userId: string, sessionId: string): Promise<void> {
    const r = await this.db.appDb
      .updateTable('ew.sessions')
      .set({ revoked_at: this.now() })
      .where('user_id', '=', userId)
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new DomainError('NOT_FOUND', 'No such session');
  }

  async endOthers(userId: string, keep: string): Promise<void> {
    await this.endAll(this.db.appDb, userId, keep);
  }

  /** Note the browser a session runs in, once, when it is first used. */
  async note(sessionId: string, userAgent: string | undefined): Promise<void> {
    await this.db.appDb
      .updateTable('ew.sessions')
      .set((eb) => ({ user_agent: eb.fn.coalesce('user_agent', eb.val(userAgent?.slice(0, 300) ?? null)), last_seen_at: this.now() }))
      .where('id', '=', sessionId)
      .execute();
  }
}
