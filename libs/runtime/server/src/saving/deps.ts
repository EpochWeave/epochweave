import type { RecordRepository, ExchangeRates } from '@ew/platform/data';
import type { WorkspaceSettingsStore } from '@ew/platform/tenancy';
import { dayIn } from '@ew/runtime/flows';
import type { Clock } from '@ew/shared/utils';
import type { WorkspaceView } from '../composition/types';

/** What saving a record works with. */
export interface SavingDeps {
  readonly repo: RecordRepository;
  readonly workspace: (tenantId: string) => Promise<WorkspaceView>;
  readonly settings: WorkspaceSettingsStore;
  readonly rates: ExchangeRates;
  readonly clock: Clock;
}

/** The day a date or a moment falls on for the workspace; today when there is none. */
export function dayOf(dated: unknown, timeZone: string, clock: Clock): string {
  if (typeof dated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dated)) return dated;
  const now = clock.now().toISOString();
  return dayIn(dated ?? now, timeZone) ?? now.slice(0, 10);
}
