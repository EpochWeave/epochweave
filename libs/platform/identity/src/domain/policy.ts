import { DomainError } from '@ew/shared/utils';

/** A role key. Roles are workspace data (see @ew/platform/authz); identity only stores the key. */
export type Role = string;

/** The role every workspace keeps at least one holder of. */
export const OWNER_ROLE = 'owner';

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export function normalizeEmail(email: string): string {
  const e = email.trim().toLowerCase();
  if (!EMAIL.test(e)) throw new DomainError('VALIDATION_FAILED', 'Enter a valid email address', { field: 'email' });
  return e;
}

/** Long passphrases over composition rules (NIST SP 800-63B). */
export function checkPassword(password: string, email: string): void {
  if (password.length < 12)
    throw new DomainError('VALIDATION_FAILED', 'Use at least 12 characters for the password', { field: 'password' });
  if (password.length > 256)
    throw new DomainError('VALIDATION_FAILED', 'Use at most 256 characters for the password', { field: 'password' });
  const local = email.split('@')[0] ?? '';
  if (password.toLowerCase() === email || (local.length >= 4 && password.toLowerCase().includes(local))) {
    throw new DomainError('VALIDATION_FAILED', 'The password must not contain your email address', { field: 'password' });
  }
}
