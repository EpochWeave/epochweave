import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '@ew/platform/tenancy';
import { AI_MIGRATIONS, AiStore } from '../../src';

const A = '00000000-0000-7000-8000-0000000000a1';
const B = '00000000-0000-7000-8000-0000000000b1';
const actor = { type: 'user' as const, id: '00000000-0000-7000-8000-0000000000c1' };
let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate([...PLATFORM_MIGRATIONS, ...AI_MIGRATIONS]);
  for (const id of [A, B]) await t.owner.query('INSERT INTO ew.tenants (id, name) VALUES ($1, $2)', [id, id]);
});
afterAll(async () => {
  await t.drop();
});

describe('AI settings and usage', () => {
  it('keeps settings per workspace and sums this month’s usage', async () => {
    const store = new AiStore(t.db);
    await store.configure(A, { provider: 'openai', model: 'gpt-test', connection: 'openai', monthlyTokenLimit: 50_000 }, actor);
    expect(await store.settings(A)).toEqual({ provider: 'openai', model: 'gpt-test', connection: 'openai', monthlyTokenLimit: 50_000 });
    expect(await store.settings(B)).toBeUndefined();
    for (const purpose of ['composer.blueprint', 'composer.blueprint', 'composer.interview'])
      await store.record(A, { actor, purpose, provider: 'openai', model: 'gpt-test', usage: { inputTokens: 100, outputTokens: 40 } });
    const m = await store.month(A);
    expect(m).toMatchObject({ inputTokens: 300, outputTokens: 120, calls: 3 });
    expect(m.byPurpose).toEqual([
      { purpose: 'composer.blueprint', tokens: 280, calls: 2 },
      { purpose: 'composer.interview', tokens: 140, calls: 1 },
    ]);
    expect((await store.month(B)).calls).toBe(0);
    await store.clear(A);
    expect(await store.settings(A)).toBeUndefined();
  });
});
