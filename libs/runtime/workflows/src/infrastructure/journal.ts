import { jsonb, type Query, type TenantDatabase } from '@ew/platform/tenancy';
import type { Clock } from '@ew/shared/utils';
import { sql } from 'kysely';
import type { RunRow, JournalEntry } from './rows';

/** Inputs larger than this are kept as a note, so one step cannot fill the journal. */
const MAX_INPUT_BYTES = 64 * 1024;
function capped(input: unknown): unknown {
  const text = JSON.stringify(input ?? null);
  return text.length > MAX_INPUT_BYTES ? { truncated: true, size: text.length, start: text.slice(0, 2000) } : input;
}

/** One turn of a share step: who got it, and how many there have been. */
interface Turn {
  readonly picked: string;
  readonly turn: number;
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

  /** Whose turn it was last in a share step of a workflow, whichever run and item it was in. */
  private lastTurn(q: Query, run: RunRow, step: string): Promise<Turn | undefined> {
    return q
      .selectFrom('ew.workflow_journal as j')
      .innerJoin('ew.workflow_runs as r', 'r.id', 'j.run_id')
      .select([sql<string>`j.output->>'picked'`.as('picked'), sql<number>`(j.output->>'turn')::int`.as('turn')])
      .where('r.workflow', '=', run.workflow)
      .where(sql<boolean>`(j.path = ${`${step}#turn`} OR j.path LIKE ${`%/${step}#turn`})`)
      .orderBy(sql`(j.output->>'turn')::int`, 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  /** Give the next turn, one run at a time, so that two runs at once never give the same one. */
  async takeTurn(run: RunRow, path: string, step: string, next: (last: string | undefined) => string): Promise<string> {
    const at = this.clock.now();
    return this.db.tx(run.tenant_id, async (q) => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${run.tenant_id}:${run.workflow}:${step}`}, 0))`.execute(q);
      const last = await this.lastTurn(q, run, step);
      const picked = next(last?.picked);
      const output = jsonb({ picked, turn: (last?.turn ?? 0) + 1 } satisfies Turn);
      await q
        .insertInto('ew.workflow_journal')
        .values({
          run_id: run.id,
          tenant_id: run.tenant_id,
          path: `${path}#turn`,
          status: 'done',
          output,
          wake_at: null,
          at,
          started_at: at,
        })
        .onConflict((oc) => oc.columns(['run_id', 'path']).doNothing())
        .execute();
      return picked;
    });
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
