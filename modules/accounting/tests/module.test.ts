import { createTestWorkspace } from '@ew/sdk/testing';
import { describe, expect, it } from 'vitest';
import mod from '../src/module';

describe('accounting', () => {
  it('declares a valid package', () => {
    expect(mod.manifest.key).toBe('accounting');
  });

  it('installs through the module host', async () => {
    const ws = await createTestWorkspace({ install: ['accounting'] });
    expect(ws.installed().map((m) => m.manifest.key)).toEqual(['accounting']);
    const entries = ws.layers.flatMap((l) => l.entries);
    expect(entries.some((e) => e.id === 'object:accounting.item')).toBe(true);
  });
});
