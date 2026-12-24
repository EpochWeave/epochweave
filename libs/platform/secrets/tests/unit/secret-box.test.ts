import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox } from '../../src';

const k1 = randomBytes(32).toString('base64');
const k2 = randomBytes(32).toString('base64');

describe('SecretBox', () => {
  it('seals and opens; the context must match; tampering is detected', () => {
    const box = new SecretBox({ k1 }, 'k1');
    const s = box.seal('top secret', 'tenant/a/webhook/x');
    expect(s).toMatch(/^v1\.k1\./);
    expect(s).not.toContain('top secret');
    expect(box.open(s, 'tenant/a/webhook/x')).toBe('top secret');
    expect(() => box.open(s, 'tenant/b/webhook/x')).toThrow();
    const parts = s.split('.');
    parts[4] = Buffer.from('tampered').toString('base64url');
    expect(() => box.open(parts.join('.'), 'tenant/a/webhook/x')).toThrow();
    expect(box.seal('top secret', 'c')).not.toBe(box.seal('top secret', 'c'));
  });

  it('rotates keys: new secrets use the current key, old ones still open', () => {
    const old = new SecretBox({ k1 }, 'k1').seal('v', 'c');
    const box = SecretBox.fromEnv(`k2:${k2},k1:${k1}`);
    expect(box.open(old, 'c')).toBe('v');
    expect(box.needsRotation(old)).toBe(true);
    expect(box.needsRotation(box.seal('v', 'c'))).toBe(false);
    expect(() => new SecretBox({ k1: 'short' }, 'k1')).toThrow(/32 bytes/);
    expect(() => SecretBox.fromEnv('')).toThrow();
  });
});
