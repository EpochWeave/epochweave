import type { TenantDatabase } from '@ew/platform/tenancy';
import type { Clock } from '@ew/shared/utils';

const KEEP_MS = 30 * 86_400_000;

/**
 * Deletes sign-in steps that ran out long ago: links to reset a password, codes and hand-overs that nobody can
 * use any more. Nothing else is deleted: events, webhook deliveries and runs stay, and so does all that people see.
 */
export class Housekeeping {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock,
  ) {}

  /** Returns how many it deleted. */
  async sweep(): Promise<number> {
    const before = new Date(this.clock.now().getTime() - KEEP_MS);
    let deleted = 0;
    for (const table of ['ew.password_resets', 'ew.mfa_challenges', 'ew.oidc_states'] as const) {
      const r = await this.db.appDb.deleteFrom(table).where('expires_at', '<', before).executeTakeFirst();
      deleted += Number(r.numDeletedRows);
    }
    return deleted;
  }
}
