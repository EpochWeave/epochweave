import { describe, expect, it } from 'vitest';
import { defineModule, ModuleValidationError, parallelDecision } from '../../src/index';

const manifest = { key: 'notes', name: 'Notes', version: '1.0.0', tier: 'partner' as const, description: '', publisher: 'p' };

describe('defineModule', () => {
  it('fills manifest defaults and freezes the definition', () => {
    const def = defineModule({ manifest, layer: [] });
    expect(def.manifest.requires).toEqual({});
    expect(Object.isFrozen(def)).toBe(true);
  });

  it('refuses server code in a partner module', () => {
    expect(() => defineModule({ manifest, layer: [], server: () => ({}) })).toThrow(ModuleValidationError);
  });
});

describe('parallelDecision', () => {
  it('wires every node between input and output', () => {
    const jdm = parallelDecision([{ kind: 'expressions', name: 'a', expressions: [{ key: 'x', value: '1' }] }]) as {
      nodes: unknown[];
      edges: unknown[];
    };
    expect(jdm.nodes).toHaveLength(3);
    expect(jdm.edges).toHaveLength(2);
  });
});
