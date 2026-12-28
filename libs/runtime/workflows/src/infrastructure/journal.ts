import { jsonb, type TenantDatabase } from '@ew/platform/tenancy';
import type { Clock } from '@ew/shared/utils';
import { sql } from 'kysely';
import type { RunRow, JournalEntry } from './rows';

/** Inputs larger than this are kept as a note, so one step cannot fill the journal. */
const MAX_INPUT_BYTES = 64 * 1024;
function capped(input: unknown): unknown {
  const text = JSON.stringify(input ?? null);
  return text.length > MAX_INPUT_BYTES ? { truncated: true, size: text.length, start: text.slice(0, 2000) } : input;
}

/** What each step of a run did, so a run that is woken again does not do it twice. */
export class Journal {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock,
  ) {}

  /** The steps a run has been through, by path. */
  async of(run: RunRow): Promise<Map<string, JournalEntry>> {
    const rows = await this.db.tx(run.tenant_id, (q) =>
      q.selectFrom('ew.workflow_journal').select(['path', 'status', 'output', 'wake_at']).where('run_id', '=', run.id).execute(),
    );
    return new Map(rows.map((r) => [r.path, { ...r, status: r.status as JournalEntry['status'] }]));
  }

  /**
   * Write a journal entry. The input and when the step started are kept from the first
   * write unless given again (ADR 0041).
   */
  async record(
    run: RunRow,
    path: string,
    status: JournalEntry['status'],
    output: unknown,
    wakeAt?: Date,
    seen: { input?: unknown; error?: unknown } = {},
  ): Promise<void> {
    const at = this.clock.now();
    const input = seen.input === undefined ? null : jsonb(capped(seen.input));
    const error = seen.error === undefined ? null : jsonb(seen.error);
    const entry = { status, output: jsonb(output ?? null), wake_at: wakeAt ?? null, at };
    await this.db.tx(run.tenant_id, (q) =>
      q
        .insertInto('ew.workflow_journal')
        .values({ run_id: run.id, tenant_id: run.tenant_id, path, ...entry, input, error, started_at: at })
        .onConflict((oc) =>
          oc.columns(['run_id', 'path']).doUpdateSet({
            ...entry,
            input: sql`coalesce(excluded.input, ew.workflow_journal.input)`,
            error: sql`excluded.error`,
          }),
        )
        .execute(),
    );
  }
}
