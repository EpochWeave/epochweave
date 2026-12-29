import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantDatabase, createTestDatabase, type TestDatabase } from '../../src';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.drop();
});

describe('connection pools', () => {
  it('survive an idle connection the server ends, and report it', async () => {
    const url = (t.db.app.options as { connectionString: string }).connectionString;
    const seen: Error[] = [];
    const db = new TenantDatabase(
      new Pool({ connectionString: url, max: 1 }),
      new Pool({ connectionString: url, max: 1 }),
      t.schemas,
      (e) => seen.push(e),
    );
    const pid = (await db.app.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid;
    // End the now idle connection from another session, as a restart or failover would.
    await t.owner.query('SELECT pg_terminate_backend($1)', [pid]);
    await expect.poll(() => seen.length, { timeout: 5000 }).toBe(1);
    expect((await db.app.query<{ one: number }>('SELECT 1 AS one')).rows[0]?.one).toBe(1);
    await db.close();
  });

  it('bound how long a runtime statement and an idle open transaction may last', async () => {
    const show = async (setting: string) => (await t.db.app.query<Record<string, string>>(`SHOW ${setting}`)).rows[0]?.[setting];
    expect(await show('statement_timeout')).toBe('1min');
    expect(await show('idle_in_transaction_session_timeout')).toBe('1min');
    expect((await t.owner.query<{ statement_timeout: string }>('SHOW statement_timeout')).rows[0]?.statement_timeout).toBe('0');
  });
});
