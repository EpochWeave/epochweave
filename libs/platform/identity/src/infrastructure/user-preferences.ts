import { userPreferencesSchema, type UserPreferences } from '@ew/shared/contracts';
import { DomainError, isRecord } from '@ew/shared/utils';
import { sql } from 'kysely';
import { jsonb, type TenantDatabase } from '@ew/platform/tenancy';

/** A person's preferences (ADR 0025): theme and display formats, the same in every workspace. */
export class UserPreferencesStore {
  constructor(private readonly db: TenantDatabase) {}

  async get(userId: string): Promise<UserPreferences> {
    const r = await this.db.appDb.selectFrom('ew.user_preferences').select('prefs').where('user_id', '=', userId).executeTakeFirst();
    const parsed = userPreferencesSchema.safeParse(isRecord(r?.prefs) ? r.prefs : {});
    return parsed.success ? parsed.data : userPreferencesSchema.parse({});
  }

  /** Merge a change; a format given as null goes back to the workspace's. */
  async set(userId: string, change: Record<string, unknown>): Promise<UserPreferences> {
    const current: Record<string, unknown> = { ...(await this.get(userId)) };
    for (const [k, v] of Object.entries(change)) {
      if (v === null) Reflect.deleteProperty(current, k);
      else current[k] = v;
    }
    const parsed = userPreferencesSchema.safeParse(current);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new DomainError('VALIDATION_FAILED', issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid preferences', {
        field: issue?.path.join('.'),
      });
    }
    const prefs = jsonb(parsed.data);
    const now = sql<Date>`now()`;
    await this.db.appDb
      .insertInto('ew.user_preferences')
      .values({ user_id: userId, prefs, updated_at: now })
      .onConflict((oc) => oc.column('user_id').doUpdateSet({ prefs, updated_at: now }))
      .execute();
    return parsed.data;
  }
}
