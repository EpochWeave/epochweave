import { describe, expect, it } from 'vitest';
import { checkPassword, normalizeEmail } from '../../src';

describe('identity policy', () => {
  it('normalizes emails and refuses invalid ones', () => {
    expect(normalizeEmail('  Ada@Example.COM ')).toBe('ada@example.com');
    expect(() => normalizeEmail('ada@')).toThrow();
  });

  it('wants long passphrases without the email in them', () => {
    expect(() => {
      checkPassword('short', 'a@b.co');
    }).toThrow(/12/);
    expect(() => {
      checkPassword('lovelace-loves-numbers', 'lovelace@b.co');
    }).toThrow(/email/);
    expect(() => {
      checkPassword('correct horse battery staple', 'lovelace@b.co');
    }).not.toThrow();
  });
});
