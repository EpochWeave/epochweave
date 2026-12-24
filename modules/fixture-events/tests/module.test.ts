import { describe, expect, it } from 'vitest';
import mod from '../src/module';

describe('fixture-events', () => {
  it('is a partner module that declares its event as data', () => {
    expect(mod.manifest.tier).toBe('partner');
    expect(mod.server).toBeUndefined();
    expect(mod.manifest.events.publishes.map((e) => `${e.name}@${String(e.version)}`)).toEqual(['orderPlaced@1']);
  });
});
