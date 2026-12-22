import { randomBytes, createHash } from 'node:crypto';

/**
 * UUIDv7: time-ordered, so primary keys insert in order and sort by creation time.
 * RFC 9562 layout: 48-bit unix ms, version 7, 12 random bits, variant, 62 random bits.
 */
export function uuidv7(now: number = Date.now()): string {
  const bytes = randomBytes(16);
  const ms = BigInt(now);
  for (let i = 0; i < 6; i++) bytes[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  return GROUPS.map(([from, to]) => bytes.subarray(from, to).toString('hex')).join('-');
}

/** Byte ranges of the five dash-separated groups (8-4-4-4-12 hex digits). */
const GROUPS: readonly (readonly [number, number])[] = [
  [0, 4],
  [4, 6],
  [6, 8],
  [8, 10],
  [10, 16],
];
const HEX = /^[\da-f]+$/;

/** Canonical lowercase UUID text, any version. */
export function isUuid(s: string): boolean {
  const parts = s.split('-');
  return parts.length === GROUPS.length && GROUPS.every(([from, to], i) => parts[i]?.length === (to - from) * 2 && HEX.test(parts[i]));
}

/** Random URL-safe token for sessions, API keys and invitations. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** SHA-256 hex digest. Tokens are stored only as hashes. */
export function sha256(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}
