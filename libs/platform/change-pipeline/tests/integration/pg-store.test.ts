import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import { PgMetadataStore, type MetadataVersion } from '../../src';

const A = '00000000-0000-7000-8000-0000000000a2';
const B = '00000000-0000-7000-8000-0000000000b2';
let t: TestDatabase;

const record = (tenantId: string, version: number): MetadataVersion => ({
  tenantId,
  version,
  at: '2026-12-20T10:00:00.000Z',
  actor: { type: 'system', id: 'test' },
  title: `v${version}`,
  source: 'user',
  ops: [],
  report: { ok: true, issues: [], diff: [], models: [], destructive: [] },
  snapshot: { requested: ['x'], modules: [], tenantEntries: [] },
});

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.provisionTenant(A, 'A');
  await t.db.provisionTenant(B, 'B');
});
afterAll(async () => {
  await t.drop();
});

describe('Postgres metadata store', () => {
  it('stores versions with optimistic concurrency and keeps tenants apart', async () => {
    const store = new PgMetadataStore(t.db);
    expect((await store.load(A)).version).toBe(0);
    await store.commit({ tenantId: A, version: 1, requested: ['x'], tenantEntries: [] }, 0, record(A, 1));
    await store.commit({ tenantId: A, version: 2, requested: ['x', 'y'], tenantEntries: [] }, 1, record(A, 2));
    await expect(store.commit({ tenantId: A, version: 2, requested: [], tenantEntries: [] }, 1, record(A, 2))).rejects.toBeInstanceOf(
      DomainError,
    );
    expect(await store.load(A)).toEqual({ tenantId: A, version: 2, requested: ['x', 'y'], tenantEntries: [] });
    expect((await store.history(A)).map((v) => v.title)).toEqual(['v1', 'v2']);
    expect(await store.history(B)).toEqual([]);
  });
});
