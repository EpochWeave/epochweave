import { verify } from '@node-rs/argon2';
import { sql } from 'kysely';
import type { Query } from '@ew/platform/tenancy';
import { DomainError, randomToken, sha256 } from '@ew/shared/utils';
import { newTotpSecret, totpUri, verifyTotp } from '../../domain/totp';
import { LIMITS, normalizeRecovery, recoveryCode, toUser, type IdentityContext, type Sealer, type Session } from './context';
import type { Sessions } from './sessions';

/** Two-factor sign-in with an authenticator app and one-time recovery codes (ADR 0027). */
export class TwoFactor {
  constructor(
    private readonly ctx: IdentityContext,
    private readonly sessions: Sessions,
  ) {}

  private now(): Date {
    return this.ctx.clock.now();
  }

  private sealer(): Sealer {
    if (!this.ctx.secrets)
      throw new DomainError('NOT_CONFIGURED', 'Two-factor sign-in needs the platform’s secret keys (SECRETS_KEYS) to be set');
    return this.ctx.secrets;
  }

  async isOn(q: Query, userId: string): Promise<boolean> {
    const m = await q.selectFrom('ew.user_mfa').select('enabled_at').where('user_id', '=', userId).executeTakeFirst();
    return m?.enabled_at != null;
  }

  /** After the password: a challenge the person answers with a code (`complete`). */
  async challenge(q: Query, userId: string): Promise<string> {
    const challenge = randomToken(32);
    await q
      .insertInto('ew.mfa_challenges')
      .values({
        token_hash: sha256(challenge),
        user_id: userId,
        expires_at: new Date(this.now().getTime() + LIMITS.mfaChallengeMinutes * 60_000),
      })
      .execute();
    return challenge;
  }

  /** Start setting up: a new secret, pending until a code confirms it. */
  async begin(userId: string): Promise<{ secret: string; uri: string }> {
    const box = this.sealer();
    return this.ctx.db.appTx(async (q) => {
      const u = await q.selectFrom('ew.users').select('email').where('id', '=', userId).executeTakeFirst();
      if (!u) throw new DomainError('NOT_FOUND', 'No such account');
      if (await this.isOn(q, userId)) throw new DomainError('CONFLICT', 'Two-factor sign-in is already on');
      const secret = newTotpSecret();
      const sealed = box.seal(secret, `user/${userId}/totp`);
      await q
        .insertInto('ew.user_mfa')
        .values({ user_id: userId, secret_sealed: sealed })
        .onConflict((oc) =>
          oc.column('user_id').doUpdateSet({ secret_sealed: sealed, enabled_at: null, last_step: 0, recovery_hashes: sql<string[]>`'{}'` }),
        )
        .execute();
      return { secret, uri: totpUri(secret, u.email) };
    });
  }

  /** Confirm setup with a code: two-factor goes on, and ten recovery codes are shown once. */
  async enable(userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    const box = this.sealer();
    return this.ctx.db.appTx(async (q) => {
      const m = await q
        .selectFrom('ew.user_mfa')
        .select(['secret_sealed', 'enabled_at'])
        .where('user_id', '=', userId)
        .forUpdate()
        .executeTakeFirst();
      if (!m) throw new DomainError('CONFLICT', 'Start setting up two-factor sign-in first');
      if (m.enabled_at) throw new DomainError('CONFLICT', 'Two-factor sign-in is already on');
      const step = verifyTotp(box.open(m.secret_sealed, `user/${userId}/totp`), code, this.now());
      if (step === undefined)
        throw new DomainError('VALIDATION_FAILED', 'That code is not right; check the time on your phone and try again', { field: 'code' });
      const codes = Array.from({ length: 10 }, () => recoveryCode());
      await q
        .updateTable('ew.user_mfa')
        .set({ enabled_at: this.now(), last_step: step, recovery_hashes: codes.map((x) => sha256(normalizeRecovery(x))) })
        .where('user_id', '=', userId)
        .execute();
      return { recoveryCodes: codes };
    });
  }

  /** Turn it off: the password and a code (or a recovery code) are asked. */
  async disable(userId: string, password: string, code: string): Promise<void> {
    const row = await this.ctx.db.appDb.selectFrom('ew.users').select('password_hash').where('id', '=', userId).executeTakeFirst();
    if (row?.password_hash == null || !(await verify(row.password_hash, password)))
      throw new DomainError('VALIDATION_FAILED', 'The password is not right', { field: 'password' });
    await this.ctx.db.appTx(async (q) => {
      if (!(await this.useCode(q, userId, code))) throw new DomainError('VALIDATION_FAILED', 'That code is not right', { field: 'code' });
      await q.deleteFrom('ew.user_mfa').where('user_id', '=', userId).execute();
    });
  }

  /** Check a code or a recovery code for the account; each works once. */
  private async useCode(q: Query, userId: string, code: string): Promise<boolean> {
    const m = await q
      .selectFrom('ew.user_mfa')
      .select(['secret_sealed', 'enabled_at', 'last_step', 'recovery_hashes'])
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
    if (!m?.enabled_at) return false;
    const step = verifyTotp(this.sealer().open(m.secret_sealed, `user/${userId}/totp`), code, this.now());
    if (step !== undefined) {
      if (step <= Number(m.last_step)) return false;
      await q.updateTable('ew.user_mfa').set({ last_step: step }).where('user_id', '=', userId).execute();
      return true;
    }
    const h = sha256(normalizeRecovery(code));
    if (!m.recovery_hashes.includes(h)) return false;
    await q
      .updateTable('ew.user_mfa')
      .set({ recovery_hashes: sql<string[]>`array_remove(recovery_hashes, ${h})` })
      .where('user_id', '=', userId)
      .execute();
    return true;
  }

  /** Answer a sign-in challenge with a code or a recovery code; five wrong answers end it. */
  async complete(challenge: string, code: string): Promise<{ session: Session; token: string }> {
    const challengeHash = sha256(challenge);
    const out = await this.ctx.db.appTx(async (q) => {
      const ch = await q
        .selectFrom('ew.mfa_challenges')
        .select(['user_id', 'expires_at', 'attempts'])
        .where('token_hash', '=', challengeHash)
        .forUpdate()
        .executeTakeFirst();
      if (!ch || new Date(ch.expires_at) <= this.now() || ch.attempts >= LIMITS.mfaAttempts)
        throw new DomainError('UNAUTHENTICATED', 'This sign-in has ended; sign in again');
      if (!(await this.useCode(q, ch.user_id, code))) {
        // Counted in this transaction, which commits: the wrong answer is refused after it.
        await q
          .updateTable('ew.mfa_challenges')
          .set((eb) => ({ attempts: eb('attempts', '+', 1) }))
          .where('token_hash', '=', challengeHash)
          .execute();
        return undefined;
      }
      await q.deleteFrom('ew.mfa_challenges').where('token_hash', '=', challengeHash).execute();
      const u = await q.selectFrom('ew.users').select(['id', 'email', 'display_name']).where('id', '=', ch.user_id).executeTakeFirst();
      if (!u) throw new DomainError('UNAUTHENTICATED', 'This sign-in has ended; sign in again');
      return this.sessions.start(q, toUser(u));
    });
    if (!out) throw new DomainError('VALIDATION_FAILED', 'That code is not right', { field: 'code' });
    return out;
  }
}
