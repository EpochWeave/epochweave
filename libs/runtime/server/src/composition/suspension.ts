import type { TenantDatabase } from '@ew/platform/tenancy';

export interface Suspension {
  readonly at: string;
  readonly reason: string;
}

/**
 * Whether staff suspended a workspace (ADR 0031). Every request asks, so answers are kept for ten
 * seconds; a suspension reaches every API instance within that time.
 */
export interface SuspensionCheck {
  readonly suspended: (tenantId: string) => Promise<Suspension | null>;
  /** Drop the kept answer after staff suspend or restore, so this instance sees it at once. */
  readonly forget: (tenantId: string) => void;
}

export function suspensionCheck(db: TenantDatabase): SuspensionCheck {
  const suspension = new Map<string, { at: number; value: Suspension | null }>();
  const suspended = async (tenantId: string): Promise<Suspension | null> => {
    const hit = suspension.get(tenantId);
    if (hit && Date.now() - hit.at < 10_000) return hit.value;
    const r = (
      await db.app.query<{ suspended_at: Date | null; suspended_reason: string | null }>(
        'SELECT suspended_at, suspended_reason FROM ew.tenants WHERE id = $1',
        [tenantId],
      )
    ).rows[0];
    const value = r?.suspended_at ? { at: new Date(r.suspended_at).toISOString(), reason: r.suspended_reason ?? '' } : null;
    if (suspension.size > 10_000) suspension.clear();
    suspension.set(tenantId, { at: Date.now(), value });
    return value;
  };
  return { suspended, forget: (tenantId) => suspension.delete(tenantId) };
}
