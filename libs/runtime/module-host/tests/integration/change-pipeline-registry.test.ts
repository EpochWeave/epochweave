/**
 * End to end: modules from the development registry are installed, customized and removed through
 * the change pipeline, which checks every affected calculation model with the logic engine.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { ChangePipeline, MemoryMetadataStore } from '@ew/platform/change-pipeline';
import { createNodeEngine, type Engine } from '@ew/kernel';
import { FixedClock } from '@ew/shared/utils';
import { DirectoryModuleSource } from '../../src/infrastructure/directory-source';
import { registryModuleLayers } from '../../src/infrastructure/registry-module-layers';

const registry = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..', '..', 'modules');
const T = '00000000-0000-7000-8000-000000000002';
const user = { type: 'user' as const, id: '00000000-0000-7000-8000-00000000000b' };

let engine: Engine;
beforeAll(async () => {
  engine = await createNodeEngine();
});

describe('change pipeline with the module registry', () => {
  it('installs a module with its dependency, customizes its model, and refuses a broken edit', async () => {
    const store = new MemoryMetadataStore();
    const pipeline = new ChangePipeline({
      store,
      modules: registryModuleLayers(new DirectoryModuleSource(registry)),
      engine,
      clock: new FixedClock(new Date('2026-12-20T00:00:00Z')),
    });

    const installed = await pipeline.apply(
      T,
      { title: 'Install', source: 'user', ops: [{ op: 'installModule', module: 'fixture-calc-extension', version: '1.0.0' }] },
      user,
      0,
    );
    expect(installed.report.models).toEqual([{ componentId: 'model:fixturecalc.quote', valid: true, examples: 2, examplesPassed: 2 }]);

    const broken = await pipeline.check(T, {
      title: 'Break it',
      source: 'ai',
      ops: [
        {
          op: 'upsertEntry',
          entry: { op: 'patch', id: 'model:fixturecalc.quote', elements: [{ id: 'value:adjustments', formula: 'subtotal' }] },
        },
      ],
    });
    expect(broken.ok).toBe(false);
    expect(broken.issues.find((i) => i.code === 'MODEL_INVALID')?.element).toBe('adjustments');

    const custom = await pipeline.apply(
      T,
      {
        title: 'Our surcharge rate',
        source: 'user',
        ops: [
          {
            op: 'upsertEntry',
            entry: {
              op: 'patch',
              id: 'model:fixturecalc.quote',
              elements: [
                { id: 'parameter:surchargeRate', versions: [{ from: '2026-01-01', value: '0.05' }] },
                { id: 'example:surcharge', expect: { total: { amount: '105', currency: 'XTS' } } },
              ],
            },
          },
        ],
      },
      user,
      1,
    );
    expect(custom.version).toBe(2);
    expect(custom.report.diff.map((d) => `${d.change} ${d.componentId}`)).toEqual(['modified model:fixturecalc.quote']);

    const required = await pipeline.check(T, {
      title: 'Remove base',
      source: 'user',
      ops: [{ op: 'uninstallModule', module: 'fixture-calc' }],
    });
    expect(required.issues.map((i) => i.code)).toContain('INVALID_CHANGE');
  });
});
