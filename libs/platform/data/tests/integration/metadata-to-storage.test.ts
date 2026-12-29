/**
 * A metadata change becomes storage in the same flow: the change pipeline checks the storage plan
 * and applies it before storing the new version; records can be saved right after.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Layer } from '@ew/shared/contracts';
import { ChangePipeline, PgMetadataStore, type ModuleLayers } from '@ew/platform/change-pipeline';
import { resolveLayers } from '@ew/platform/layering';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { Engine } from '@ew/kernel';
import { DomainError, FixedClock } from '@ew/shared/utils';
import { metadataStorage, objectModels, RecordRepository, recordTables } from '../../src';

const T = '00000000-0000-7000-8000-0000000000a4';
const user = { type: 'user' as const, id: '00000000-0000-7000-8000-0000000000c4' };
const noModules: ModuleLayers = {
  plan: () => Promise.resolve([]),
  layer: () => Promise.reject(new Error('none')),
  requiredBy: () => Promise.resolve([]),
};
// No models in these change sets, so the engine is never called.
const engine = new Engine({ name: 'wasm', calculate: () => '{"error":{"code":"INTERNAL","message":"not used"}}' });
let t: TestDatabase;
let pipeline: ChangePipeline;

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.provisionTenant(T, 'T');
  pipeline = new ChangePipeline({
    store: new PgMetadataStore(t.db),
    modules: noModules,
    engine,
    clock: new FixedClock(new Date('2026-12-22T00:00:00Z')),
    storage: metadataStorage(recordTables(t.owner)),
  });
});
afterAll(async () => {
  await t.drop();
});

describe('metadata to storage', () => {
  it('creates tables with the metadata version, then blocks a type change and asks before a drop', async () => {
    await pipeline.apply(
      T,
      {
        title: 'Projects',
        source: 'ai',
        ops: [
          {
            op: 'upsertEntry',
            entry: {
              op: 'define',
              id: 'object:custom.project',
              type: 'object',
              props: { key: 'custom.project', labelSingular: 'Project', labelPlural: 'Projects' },
            },
          },
          {
            op: 'upsertEntry',
            entry: {
              op: 'define',
              id: 'field:custom.project.budget',
              type: 'field',
              props: { object: 'custom.project', key: 'budget', type: 'money', label: 'Budget' },
            },
          },
        ],
      },
      user,
      0,
    );
    const store = new PgMetadataStore(t.db);
    const layers: Layer[] = [{ id: 'tenant', kind: 'tenant', entries: [...(await store.load(T)).tenantEntries] }];
    const model = objectModels(resolveLayers(layers).components).get('custom.project');
    if (!model) throw new Error('no model');
    const rec = await new RecordRepository(t.db).create({ tenantId: T, actor: user }, model, {
      budget: { amount: '1200', currency: 'KES' },
    });
    expect(rec.values['budget']).toEqual({ amount: '1200', currency: 'KES' });

    const blocked = await pipeline.check(T, {
      title: 'Budget as text',
      source: 'user',
      ops: [{ op: 'upsertEntry', entry: { op: 'patch', id: 'field:custom.project.budget', props: { type: 'text' } } }],
    });
    expect(blocked.issues.find((i) => i.code === 'STORAGE_BLOCKED')?.message).toMatch(/data migration/);

    const drop = {
      title: 'Remove budget',
      source: 'user' as const,
      ops: [{ op: 'removeEntry' as const, id: 'field:custom.project.budget' }],
    };
    await expect(pipeline.apply(T, drop, user, 1)).rejects.toSatisfy(
      (e: unknown) => e instanceof DomainError && e.code === 'DESTRUCTIVE_CHANGE_NEEDS_APPROVAL',
    );
    const r = await pipeline.apply(T, { ...drop, approveDestructive: true }, user, 1);
    expect(r.version).toBe(2);
    const cols = await t.owner.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'custom__project'",
      [`t_${T.replace(/-/g, '')}`],
    );
    expect(cols.rows.map((c) => c.column_name)).not.toContain('budget');
  });
});
