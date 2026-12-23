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
    const db = new TenantDatabase(new Pool({ connectionString: url, max: 1 }), new Pool({ connectionString: url, max: 1 }), (e) =>
      seen.push(e),
    );
    const pid = (await db.app.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid;
    // End the now idle connection from another session, as a restart or failover would.
    await t.db.owner.query('SELECT pg_terminate_backend($1)', [pid]);
    await expect.poll(() => seen.length, { timeout: 5000 }).toBe(1);
    expect((await db.app.query<{ one: number }>('SELECT 1 AS one')).rows[0]?.one).toBe(1);
    await db.close();
  });
});
