/** One transaction for several (ADR 0045): all of it or nothing, for one workspace, with events held back. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, WorkspaceSettingsStore, type TestDatabase } from '../../src';

let t: TestDatabase;
const A = randomUUID();
const B = randomUUID();
beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate();
  for (const id of [A, B]) await t.db.provisionTenant(id, 'W');
});
afterAll(async () => {
  await t.drop();
});

const add = (tenant: string, field: string) =>
  t.db.tx(tenant, (q) => q.insertInto('ew.sequences').values({ tenant_id: tenant, field, prefix: '', last: '1' }).execute());
const fields = async (tenant: string): Promise<string[]> =>
  (await t.db.tx(tenant, (q) => q.selectFrom('ew.sequences').select('field').orderBy('field').execute())).map((r) => r.field);

describe('joined transactions', () => {
  it('commit everything together, and let later steps see earlier ones', async () => {
    await t.db.joined(A, { holdEvents: false }, async () => {
      await add(A, 'one');
      await add(A, 'two');
      expect(await fields(A)).toEqual(['one', 'two']);
    });
    expect(await fields(A)).toEqual(['one', 'two']);
  });

  it('keep nothing when a part fails, even when the failure was caught', async () => {
    const caught = t.db.joined(A, { holdEvents: false }, async () => {
      await add(A, 'three');
      await t.db.tx(A, () => Promise.reject(new Error('refused'))).catch(() => undefined);
    });
    await expect(caught).rejects.toThrow('refused');
    expect(await fields(A)).toEqual(['one', 'two']);
  });

  it('join only their own workspace: another one keeps its own transaction and its own rows', async () => {
    const failed = t.db.joined(A, { holdEvents: true }, async () => {
      await add(B, 'of B');
      expect(await fields(B)).toEqual(['of B']);
      expect([t.db.holdsEvents(A), t.db.holdsEvents(B)]).toEqual([true, false]);
      throw new Error('stop');
    });
    await expect(failed).rejects.toThrow('stop');
    expect(await fields(B)).toEqual(['of B']);
    expect(t.db.holdsEvents(A)).toBe(false);
  });

  it('read the settings of the workspace on their own connection, so that as many as there are never wait for each other', async () => {
    const settings = new WorkspaceSettingsStore(t.db);
    const all = t.db.app.options.max;
    let holding = 0;
    let everyone = (): void => undefined;
    const full = new Promise<void>((done) => (everyone = done));
    const saves = Array.from({ length: all }, () =>
      t.db.joined(A, { holdEvents: false }, async () => {
        holding += 1;
        if (holding === all) everyone();
        await full;
        return (await settings.get(A)).name;
      }),
    );
    expect(await Promise.all(saves)).toEqual(Array.from({ length: all }, () => 'W'));
  });
});
