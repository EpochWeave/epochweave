import { DomainError, uuidv7 } from '@ew/shared/utils';
import { normalizeEmail } from '../../domain/policy';
import { toUser, type IdentityContext, type Session, type User } from './context';
import type { Sessions } from './sessions';

export interface ExternalIdentity {
  readonly provider: string;
  readonly subject: string;
  readonly email: string | undefined;
  readonly emailVerified: boolean;
  readonly name: string | undefined;
}

/**
 * Sign-in through a sign-on provider (ADR 0027): by the provider's subject; on first use by a
 * verified email (linking that account), else a new account without a password. Two-factor is the
 * provider's job here.
 */
export class SingleSignOn {
  constructor(
    private readonly ctx: IdentityContext,
    private readonly sessions: Sessions,
  ) {}

  async signIn(
    input: ExternalIdentity,
    options: { allowNewAccounts?: boolean } = {},
  ): Promise<{ session: Session; token: string; created: boolean }> {
    const turnedOff = (): DomainError => new DomainError('UNAUTHENTICATED', 'This account is turned off');
    return this.ctx.db.appTx(async (q) => {
      const linked = await q
        .selectFrom('ew.user_identities as i')
        .innerJoin('ew.users as u', 'u.id', 'i.user_id')
        .select(['u.id', 'u.email', 'u.display_name', 'u.disabled_at'])
        .where('i.provider', '=', input.provider)
        .where('i.subject', '=', input.subject)
        .executeTakeFirst();
      if (linked) {
        if (linked.disabled_at !== null) throw turnedOff();
        return { ...(await this.sessions.start(q, toUser(linked))), created: false };
      }
      if (input.email === undefined || !input.emailVerified)
        throw new DomainError('UNAUTHENTICATED', 'The provider did not confirm an email address for this account');
      const email = normalizeEmail(input.email);
      const existing = await q
        .selectFrom('ew.users')
        .select(['id', 'email', 'display_name', 'disabled_at'])
        .where('email', '=', email)
        .executeTakeFirst();
      let user: User;
      let created = false;
      if (existing) {
        if (existing.disabled_at !== null) throw turnedOff();
        user = toUser(existing);
      } else {
        if (options.allowNewAccounts === false)
          throw new DomainError('FEATURE_OFF', 'Sign-up is closed for now; only existing accounts can sign in');
        const displayName = (input.name?.trim() || email.split('@')[0] || email).slice(0, 120);
        user = { id: uuidv7(), email, displayName };
        await q.insertInto('ew.users').values({ id: user.id, email, display_name: displayName, password_hash: null }).execute();
        created = true;
      }
      await q
        .insertInto('ew.user_identities')
        .values({ provider: input.provider, subject: input.subject, user_id: user.id, email })
        .execute();
      return { ...(await this.sessions.start(q, user)), created };
    });
  }
}
