import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import wabtInit from 'wabt';
import mod from '../src/module';

describe('fixture-wasm', () => {
  it('ships the plugin its .wat describes, with the checksum in its manifest', async () => {
    const wabt = await wabtInit();
    const m = wabt.parseWat('plugin.wat', readFileSync(new URL('../src/plugin.wat', import.meta.url), 'utf8'));
    const built = Buffer.from(m.toBinary({}).buffer);
    m.destroy();
    const committed = readFileSync(new URL('../src/plugin.wasm', import.meta.url));
    expect(committed.equals(built)).toBe(true);
    expect(createHash('sha256').update(committed).digest('hex')).toBe(mod.manifest.extensions?.sha256);
  });

  it('is a partner module without server code', () => {
    expect(mod.manifest.tier).toBe('partner');
    expect(mod.server).toBeUndefined();
  });
});
