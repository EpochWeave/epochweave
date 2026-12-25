import { hash } from '@node-rs/argon2';
import { DomainError, randomToken, sha256 } from '@ew/shared/utils';
import { checkPassword, normalizeEmail } from '../../domain/policy';
import { ARGON, LIMITS, toUser, type IdentityContext, type User } from './context';
import type { Sessions } from './sessions';

/** Password reset by an emailed link: it works once, within the hour, and ends every session. */
export class PasswordReset {
  constructor(
    private readonly ctx: IdentityContext,
    private readonly sessions: Sessions,
  ) {}

  private now(): Date {
    return this.ctx.clock.now();
  }

  /**
   * A reset token for the account with this email, to send by email; undefined when there is no
   * such account. Callers answer the same either way.
   */
  async request(emailInput: string): Promise<{ token: string; user: User } | undefined> {
    let email: string;
    try {
      email = normalizeEmail(emailInput);
    } catch {
      return undefined;
    }
    return this.ctx.db.appTx(async (q) => {
      const u = await q
        .selectFrom('ew.users')
        .select(['id', 'email', 'display_name', 'disabled_at'])
        .where('email', '=', email)
        .executeTakeFirst();
      if (!u || u.disabled_at !== null) return undefined;
      const token = randomToken(32);
      const now = this.now();
      await q
        .insertInto('ew.password_resets')
        .values({
          token_hash: sha256(token),
          user_id: u.id,
          created_at: now,
          expires_at: new Date(now.getTime() + LIMITS.resetMinutes * 60_000),
        })
        .execute();
      return { token, user: toUser(u) };
    });
  }

  /** Set a new password with a reset token. A sign-in pause from wrong passwords is lifted too. */
  async complete(token: string, password: string): Promise<void> {
    const fail = new DomainError('VALIDATION_FAILED', 'This reset link is not valid any more; ask for a new one', { field: 'token' });
    const tokenHash = sha256(token);
    const row = await this.ctx.db.appDb
      .selectFrom('ew.password_resets as r')
      .innerJoin('ew.users as u', 'u.id', 'r.user_id')
      .select(['r.user_id', 'r.expires_at', 'r.used_at', 'u.email'])
      .where('r.token_hash', '=', tokenHash)
      .executeTakeFirst();
    if (!row || row.used_at !== null || new Date(row.expires_at) <= this.now()) throw fail;
    checkPassword(password, row.email);
    const passwordHash = await hash(password, ARGON);
    await this.ctx.db.appTx(async (q) => {
      const used = await q
        .updateTable('ew.password_resets')
        .set({ used_at: this.now() })
        .where('token_hash', '=', tokenHash)
        .where('used_at', 'is', null)
        .executeTakeFirst();
      if (used.numUpdatedRows === 0n) throw fail;
      await q
        .updateTable('ew.users')
        .set({ password_hash: passwordHash, failed_sign_ins: 0, sign_in_locked_until: null })
        .where('id', '=', row.user_id)
        .execute();
      await this.sessions.endAll(q, row.user_id);
    });
  }
}
