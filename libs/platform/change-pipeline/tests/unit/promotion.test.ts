import { describe, expect, it } from 'vitest';
import type { LayerEntry } from '@ew/shared/contracts';
import { promotionPlan, type MetadataSide } from '../../src';

const entry = (id: string, label: string): LayerEntry => ({ op: 'define', id, type: 'object', props: { label } }) as unknown as LayerEntry;
const side = (requested: string[], modules: [string, string][], entries: LayerEntry[]): MetadataSide => ({
  requested,
  modules: modules.map(([key, version]) => ({ key, version })),
  tenantEntries: entries,
});

describe('promotion plan', () => {
  const base = side(['accounting'], [['accounting', '0.6.0']], [entry('object:custom.a', 'A'), entry('object:custom.b', 'B')]);

  it('turns what the sandbox changed into ops for the source', () => {
    const sandbox = side(
      ['accounting', 'crm'],
      [
        ['accounting', '0.7.0'],
        ['crm', '1.0.0'],
      ],
      [entry('object:custom.a', 'A2'), entry('object:custom.c', 'C')],
    );
    expect(promotionPlan(base, sandbox, base)).toEqual({
      conflicts: [],
      ops: [
        { op: 'upgradeModule', module: 'accounting', version: '0.7.0' },
        { op: 'installModule', module: 'crm', version: '1.0.0' },
        { op: 'upsertEntry', entry: entry('object:custom.a', 'A2') },
        { op: 'removeEntry', id: 'object:custom.b' },
        { op: 'upsertEntry', entry: entry('object:custom.c', 'C') },
      ],
    });
  });

  it('is empty when nothing changed, and ignores what only the source changed', () => {
    const source = side(
      ['accounting'],
      [['accounting', '0.6.0']],
      [entry('object:custom.a', 'Changed in production'), entry('object:custom.b', 'B')],
    );
    expect(promotionPlan(base, base, source)).toEqual({ ops: [], conflicts: [] });
  });

  it('lists what both changed as conflicts', () => {
    const sandbox = side([], [], [entry('object:custom.a', 'Sandbox'), entry('object:custom.b', 'B')]);
    const source = side(['accounting'], [['accounting', '0.6.1']], [entry('object:custom.a', 'Production'), entry('object:custom.b', 'B')]);
    expect(promotionPlan(base, sandbox, source).conflicts).toEqual([
      'Module accounting also changed in the workspace since the sandbox was made',
      'object:custom.a also changed in the workspace since the sandbox was made',
    ]);
  });

  it('refuses two upgrades at once', () => {
    const b = side(
      ['x', 'y'],
      [
        ['x', '1.0.0'],
        ['y', '1.0.0'],
      ],
      [],
    );
    const s = side(
      ['x', 'y'],
      [
        ['x', '2.0.0'],
        ['y', '2.0.0'],
      ],
      [],
    );
    expect(promotionPlan(b, s, b).conflicts).toEqual(['More than one module was upgraded in the sandbox; promote one upgrade at a time']);
  });
});
