/**
 * The change pipeline against the real logic engine, with an in-memory registry and store.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Actor, ChangeSetInput, Layer, LayerEntry } from '@ew/shared/contracts';
import { createNodeEngine, type Engine } from '@ew/kernel';
import { DomainError, FixedClock } from '@ew/shared/utils';
import { ChangePipeline, MemoryMetadataStore, type ModuleLayers, type PlannedModule } from '../../src';

const T = '00000000-0000-7000-8000-000000000001';
const user: Actor = { type: 'user', id: '00000000-0000-7000-8000-00000000000a' };
const agent: Actor = { type: 'agent', id: 'composer', onBehalfOf: user.id };

/** Registry of test packages: key@version -> requires + entries. */
const registry: Record<string, { requires: string[]; entries: LayerEntry[] }> = {
  'shop@1.0.0': {
    requires: [],
    entries: [
      {
        op: 'define',
        id: 'object:shop.order',
        type: 'object',
        props: { key: 'shop.order', labelSingular: 'Order', labelPlural: 'Orders' },
      },
      {
        op: 'define',
        id: 'field:shop.order.total',
        type: 'field',
        props: { object: 'shop.order', key: 'total', type: 'money', label: 'Total' },
        ownership: { type: 'locked' },
      },
      {
        op: 'define',
        id: 'model:shop.total',
        type: 'model',
        props: {
          name: 'Order total',
          object: 'shop.order',
          elements: [
            { id: 'input:amount', kind: 'input', name: 'amount', type: 'money' },
            { id: 'value:fee', kind: 'value', name: 'fee', formula: 'ROUND(amount * 2%, 0.01)' },
            { id: 'value:total', kind: 'value', name: 'total', formula: 'amount + fee' },
            {
              id: 'example:one',
              kind: 'example',
              name: 'one hundred',
              input: { amount: { amount: '100', currency: 'XTS' } },
              expect: { total: { amount: '102', currency: 'XTS' } },
            },
          ],
        },
      },
    ],
  },
  'shop@2.0.0': {
    requires: [],
    entries: [
      {
        op: 'define',
        id: 'object:shop.order',
        type: 'object',
        props: { key: 'shop.order', labelSingular: 'Order', labelPlural: 'Sales orders' },
      },
      {
        op: 'define',
        id: 'field:shop.order.total',
        type: 'field',
        props: { object: 'shop.order', key: 'total', type: 'money', label: 'Total' },
      },
    ],
  },
  'shop-extra@1.0.0': { requires: ['shop'], entries: [{ op: 'patch', id: 'object:shop.order', props: { icon: 'cart' } }] },
};

const modules: ModuleLayers = {
  plan(requested) {
    const out: PlannedModule[] = [];
    const add = (spec: string): void => {
      const [key = '', version] = spec.split('@');
      const id =
        version !== undefined
          ? `${key}@${version}`
          : Object.keys(registry)
              .filter((k) => k.startsWith(`${key}@`))
              .sort()[0];
      const pkg = id === undefined ? undefined : registry[id];
      if (pkg === undefined || id === undefined) throw new Error(`Module ${spec} is not in the registry`);
      for (const r of pkg.requires) if (!out.some((m) => m.key === r) && !requested.some((x) => x.startsWith(`${r}@`))) add(r);
      if (!out.some((m) => m.key === key)) out.push({ key, version: id.split('@')[1] ?? '' });
    };
    for (const r of [...requested].sort((a, b) => (a.startsWith('shop@') ? -1 : b.startsWith('shop@') ? 1 : 0))) add(r);
    return Promise.resolve(out);
  },
  layer(m): Promise<Layer> {
    const pkg = registry[`${m.key}@${m.version}`];
    if (!pkg) return Promise.reject(new Error(`missing ${m.key}@${m.version}`));
    return Promise.resolve({ id: `module:${m.key}`, kind: 'module', module: m.key, version: m.version, entries: pkg.entries });
  },
  requiredBy(key, planned) {
    return Promise.resolve(planned.filter((m) => registry[`${m.key}@${m.version}`]?.requires.includes(key)).map((m) => m.key));
  },
};

let engine: Engine;
beforeAll(async () => {
  engine = await createNodeEngine();
});

function setup(): { pipeline: ChangePipeline; store: MemoryMetadataStore } {
  const store = new MemoryMetadataStore();
  return { store, pipeline: new ChangePipeline({ store, modules, engine, clock: new FixedClock(new Date('2026-12-20T10:00:00Z')) }) };
}

const cs = (ops: ChangeSetInput['ops'], extra: Partial<ChangeSetInput> = {}): ChangeSetInput => ({
  title: 'change',
  source: 'user',
  ops,
  ...extra,
});
const modelPatch = (elements: Record<string, unknown>[]): ChangeSetInput['ops'][number] => ({
  op: 'upsertEntry',
  entry: { op: 'patch', id: 'model:shop.total', elements },
});

async function installed(): Promise<{ pipeline: ChangePipeline; store: MemoryMetadataStore }> {
  const s = setup();
  await s.pipeline.apply(T, cs([{ op: 'installModule', module: 'shop', version: '1.0.0' }]), user, 0);
  return s;
}

async function rejection(p: Promise<unknown>): Promise<DomainError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e;
    throw e;
  }
  throw new Error('expected a rejection');
}

describe('change pipeline', () => {
  it('installs a module as version 1 and reports what was added', async () => {
    const { pipeline } = setup();
    const r = await pipeline.apply(T, cs([{ op: 'installModule', module: 'shop', version: '1.0.0' }]), user, 0);
    expect(r.version).toBe(1);
    expect(r.report.diff.map((d) => `${d.change} ${d.componentId}`)).toEqual([
      'added field:shop.order.total',
      'added model:shop.total',
      'added object:shop.order',
    ]);
    expect(r.report.models).toEqual([{ componentId: 'model:shop.total', valid: true, examples: 1, examplesPassed: 1 }]);
  });

  it('refuses a model change that does not type-check, pointing at the element and formula range', async () => {
    const { pipeline, store } = await installed();
    const report = await pipeline.check(T, cs([modelPatch([{ id: 'value:fee', formula: 'amount * amount' }])]));
    expect(report.ok).toBe(false);
    const issue = report.issues.find((i) => i.code === 'MODEL_INVALID');
    expect(issue?.element).toBe('fee');
    expect(issue?.span).toBeDefined();
    const err = await rejection(pipeline.apply(T, cs([modelPatch([{ id: 'value:fee', formula: 'amount * amount' }])]), user, 1));
    expect(err.code).toBe('VALIDATION_FAILED');
    expect((await store.load(T)).version).toBe(1);
  });

  it('refuses a change that breaks one of the model examples', async () => {
    const { pipeline } = await installed();
    const report = await pipeline.check(T, cs([modelPatch([{ id: 'value:fee', formula: 'ROUND(amount * 3%, 0.01)' }])]));
    expect(report.issues.map((i) => i.code)).toContain('MODEL_EXAMPLE_FAILED');
  });

  it('applies a valid change with its example updated, and records who made it', async () => {
    const { pipeline } = await installed();
    const r = await pipeline.apply(
      T,
      cs(
        [
          modelPatch([
            { id: 'value:fee', formula: 'ROUND(amount * 3%, 0.01)' },
            { id: 'example:one', expect: { total: { amount: '103', currency: 'XTS' } } },
          ]),
        ],
        { source: 'ai', title: 'Raise the fee to 3%' },
      ),
      agent,
      1,
    );
    expect(r.version).toBe(2);
    const history = await pipeline.history(T);
    expect(history.map((h) => [h.version, h.actor.type, h.source, h.title])).toEqual([
      [1, 'user', 'user', 'change'],
      [2, 'agent', 'ai', 'Raise the fee to 3%'],
    ]);
  });

  it('rejects a stale version', async () => {
    const { pipeline } = await installed();
    const err = await rejection(pipeline.apply(T, cs([modelPatch([{ id: 'value:fee', label: 'Fee' }])]), user, 0));
    expect(err.code).toBe('VERSION_CONFLICT');
  });

  it('finds broken references and locked properties', async () => {
    const { pipeline } = await installed();
    const report = await pipeline.check(
      T,
      cs([
        {
          op: 'upsertEntry',
          entry: {
            op: 'define',
            id: 'view:custom.orders',
            type: 'view',
            props: { object: 'shop.order', name: 'Orders', kind: 'table', elements: [{ id: 'x', field: 'missing' }] },
          },
        },
        { op: 'upsertEntry', entry: { op: 'patch', id: 'field:shop.order.total', props: { type: 'text' } } },
      ]),
    );
    expect(report.issues.filter((i) => i.severity === 'error').map((i) => i.code)).toEqual(
      expect.arrayContaining(['BROKEN_REFERENCE', 'LOCKED_PROPERTY']),
    );
  });

  it('asks for explicit approval before removing stored data', async () => {
    const { pipeline } = await installed();
    const field: LayerEntry = {
      op: 'define',
      id: 'field:shop.order.note',
      type: 'field',
      props: { object: 'shop.order', key: 'note', type: 'text', label: 'Note' },
    };
    await pipeline.apply(T, cs([{ op: 'upsertEntry', entry: field }]), user, 1);
    const err = await rejection(pipeline.apply(T, cs([{ op: 'removeEntry', id: field.id }]), user, 2));
    expect(err.code).toBe('DESTRUCTIVE_CHANGE_NEEDS_APPROVAL');
    const r = await pipeline.apply(T, cs([{ op: 'removeEntry', id: field.id }], { approveDestructive: true }), user, 2);
    expect(r.report.destructive).toEqual(['field:shop.order.note']);
  });

  it('rolls back to an earlier version as a new, fully checked version', async () => {
    const { pipeline, store } = await installed();
    await pipeline.apply(T, cs([modelPatch([{ id: 'value:fee', formula: 'ROUND(amount * 2%, 0.01, "up")' }])]), user, 1);
    const r = await pipeline.rollback(T, 1, user, 2);
    expect(r.version).toBe(3);
    expect((await store.load(T)).tenantEntries).toEqual([]);
  });

  it('asks before a roll back deletes what was stored since, naming the field', async () => {
    const { pipeline } = await installed();
    const field: LayerEntry = {
      op: 'define',
      id: 'field:shop.order.note',
      type: 'field',
      props: { object: 'shop.order', key: 'note', type: 'text', label: 'Note' },
    };
    await pipeline.apply(T, cs([{ op: 'upsertEntry', entry: field }]), user, 1);
    const err = await rejection(pipeline.rollback(T, 1, user, 2));
    expect(err.code).toBe('DESTRUCTIVE_CHANGE_NEEDS_APPROVAL');
    expect(err.message).toContain('Note of ');
    expect((await pipeline.rollback(T, 1, user, 2, true)).version).toBe(3);
  });

  it('upgrades a module: conflicts need a decision, then the tenant value is kept or dropped', async () => {
    const { pipeline, store } = await installed();
    await pipeline.apply(
      T,
      cs([{ op: 'upsertEntry', entry: { op: 'patch', id: 'object:shop.order', props: { labelPlural: 'My orders' } } }]),
      user,
      1,
    );
    const report = await pipeline.check(T, cs([{ op: 'upgradeModule', module: 'shop', version: '2.0.0' }]));
    const conflict = report.issues.find((i) => i.code === 'UPGRADE_CONFLICT');
    expect(conflict?.conflictKey).toBe('object:shop.order#labelPlural');
    const r = await pipeline.apply(
      T,
      cs([{ op: 'upgradeModule', module: 'shop', version: '2.0.0', resolutions: { 'object:shop.order#labelPlural': 'keepTenant' } }]),
      user,
      2,
    );
    // The tenant's label wins, so the object does not change at all.
    expect(r.report.diff.some((d) => d.componentId === 'object:shop.order')).toBe(false);
    expect((await store.load(T)).tenantEntries).toEqual([{ op: 'patch', id: 'object:shop.order', props: { labelPlural: 'My orders' } }]);
    expect(r.report.diff.some((d) => d.componentId === 'model:shop.total' && d.change === 'removed')).toBe(true);
  });

  it('will not uninstall a module another module requires', async () => {
    const { pipeline } = await installed();
    await pipeline.apply(T, cs([{ op: 'installModule', module: 'shop-extra', version: '1.0.0' }]), user, 1);
    const report = await pipeline.check(T, cs([{ op: 'uninstallModule', module: 'shop' }]));
    expect(report.issues.map((i) => i.code)).toContain('MODULE_STILL_REQUIRED');
  });

  it('reports a malformed change set instead of throwing', async () => {
    const { pipeline } = setup();
    const report = await pipeline.check(T, { title: '', source: 'user', ops: [] });
    expect(report.ok).toBe(false);
    expect(report.issues[0]?.code).toBe('INVALID_CHANGE');
  });
});
