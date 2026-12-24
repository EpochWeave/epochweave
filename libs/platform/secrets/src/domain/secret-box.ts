import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encrypts secrets at rest with AES-256-GCM. Keys are named so they can be rotated: new secrets use
 * the current key, old ones still open with the key they were sealed with. The context (e.g.
 * "tenant/<id>/webhook/<workflow>") is bound as associated data, so a sealed value copied to
 * another place does not open there.
 *
 * Sealed form: `v1.<keyId>.<iv>.<tag>.<ciphertext>` (base64url parts).
 */
export class SecretBox {
  private readonly keys: ReadonlyMap<string, Buffer>;

  /**
   * @param keys key id -> 32-byte key in base64. @param current the id that seals new secrets.
   */
  constructor(
    keys: Readonly<Record<string, string>>,
    private readonly current: string,
  ) {
    const m = new Map<string, Buffer>();
    for (const [id, b64] of Object.entries(keys)) {
      if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id)) throw new Error(`Invalid secret key id "${id}"`);
      const key = Buffer.from(b64, 'base64');
      if (key.length !== 32) throw new Error(`Secret key "${id}" must be 32 bytes (base64)`);
      m.set(id, key);
    }
    if (!m.has(current)) throw new Error(`The current secret key "${current}" is not configured`);
    this.keys = m;
  }

  /** From an env value like "k2:BASE64,k1:BASE64": the first key seals, all open. */
  static fromEnv(value: string): SecretBox {
    const pairs = value
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const i = p.indexOf(':');
        if (i < 1) throw new Error('SECRETS_KEYS must look like "keyId:base64,keyId:base64"');
        return [p.slice(0, i), p.slice(i + 1)] as const;
      });
    const [first] = pairs;
    if (!first) throw new Error('SECRETS_KEYS is empty');
    return new SecretBox(Object.fromEntries(pairs), first[0]);
  }

  seal(plaintext: string, context: string): string {
    const key = this.keys.get(this.current) as Buffer;
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    c.setAAD(Buffer.from(context, 'utf8'));
    const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
    return ['v1', this.current, iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
  }

  open(sealed: string, context: string): string {
    const [v, keyId, iv, tag, ct] = sealed.split('.');
    if (v !== 'v1' || keyId === undefined || iv === undefined || tag === undefined || ct === undefined)
      throw new Error('Not a sealed secret');
    const key = this.keys.get(keyId);
    if (!key) throw new Error(`The secret was sealed with key "${keyId}", which is no longer configured`);
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAAD(Buffer.from(context, 'utf8'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  }

  /** Whether a sealed value uses an older key and should be sealed again. */
  needsRotation(sealed: string): boolean {
    return sealed.split('.')[1] !== this.current;
  }
}
