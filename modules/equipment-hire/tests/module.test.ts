import { createTestWorkspace } from '@ew/sdk/testing';
import { describe, expect, it } from 'vitest';
import mod from '../src/module';

describe('equipment-hire', () => {
  it('declares a valid package', () => {
    expect(mod.manifest.key).toBe('equipment-hire');
  });

  it('installs through the module host', async () => {
    const ws = await createTestWorkspace({ install: ['equipment-hire'] });
    expect(ws.installed().map((m) => m.manifest.key)).toEqual(['equipment-hire']);
    const entries = ws.layers.flatMap((l) => l.entries);
    expect(entries.some((e) => e.id === 'object:equipmenthire.item')).toBe(true);
  });
});
