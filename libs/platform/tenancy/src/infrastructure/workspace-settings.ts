import { DomainError } from '@ew/shared/utils';
import type { TenantDatabase } from './database';

export interface WorkspaceSettings {
  readonly name: string;
  /** IANA time zone, e.g. "Africa/Nairobi". Schedules fire in it. */
  readonly timeZone: string;
}

/** True for a time zone the runtime knows (IANA names, "UTC"). */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(tz);
  } catch {
    return false;
  }
}

/** Settings of one workspace, read and changed by the platform (who may is up to the caller). */
export class WorkspaceSettingsStore {
  constructor(private readonly db: TenantDatabase) {}

  async get(tenantId: string): Promise<WorkspaceSettings> {
    const r = (
      await this.db.app.query<{ name: string; time_zone: string }>('SELECT name, time_zone FROM ew.tenants WHERE id = $1', [tenantId])
    ).rows[0];
    if (!r) throw new DomainError('NOT_FOUND', 'No such workspace');
    return { name: r.name, timeZone: r.time_zone };
  }

  async setTimeZone(tenantId: string, timeZone: string): Promise<WorkspaceSettings> {
    if (!isTimeZone(timeZone))
      throw new DomainError('VALIDATION_FAILED', `"${timeZone}" is not a time zone (use a name like Africa/Nairobi)`, {
        field: 'timeZone',
      });
    await this.db.app.query('UPDATE ew.tenants SET time_zone = $2 WHERE id = $1', [tenantId, timeZone]);
    return this.get(tenantId);
  }
}
