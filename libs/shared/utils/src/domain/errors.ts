/**
 * Stable error codes. API layers map these to HTTP status and GraphQL extensions.
 * Codes never change meaning; add new ones instead.
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: 422,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VERSION_CONFLICT: 409,
  FORBIDDEN: 403,
  UNAUTHENTICATED: 401,
  LOCKED_PROPERTY: 409,
  INVALID_TRANSITION: 409,
  DESTRUCTIVE_CHANGE_NEEDS_APPROVAL: 409,
  SCENARIO_FAILED: 422,
  DEPENDENCY_MISSING: 409,
  RATE_LIMITED: 429,
  IDEMPOTENCY_MISMATCH: 409,
  EXTENSION_FAILED: 500,
  UPSTREAM_FAILED: 502,
  NOT_CONFIGURED: 503,
  /** The workspace was suspended by EpochWeave staff (ADR 0031). */
  WORKSPACE_SUSPENDED: 423,
  FEATURE_OFF: 403,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** A typed, expected failure of a domain operation. Never thrown for programmer bugs. */
export class DomainError extends Error {
  override readonly name = 'DomainError';
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
  }

  get httpStatus(): number {
    return ERROR_CODES[this.code];
  }

  toJSON(): { code: ErrorCode; message: string; details: Readonly<Record<string, unknown>> } {
    return { code: this.code, message: this.message, details: this.details };
  }
}

export function isDomainError(e: unknown): e is DomainError {
  return e instanceof DomainError;
}

/** Narrow an unknown caught value to an Error without losing information. */
export function toError(e: unknown): Error {
  if (e instanceof Error) return e;
  return new Error(typeof e === 'string' ? e : JSON.stringify(e));
}

/** Exhaustiveness helper for discriminated unions. */
export function assertNever(x: never, what = 'value'): never {
  throw new Error(`Unexpected ${what}: ${JSON.stringify(x)}`);
}

/** Throw a DomainError when the condition is false. */
export function ensure(condition: unknown, code: ErrorCode, message: string, details?: Record<string, unknown>): asserts condition {
  if (!condition) throw new DomainError(code, message, details);
}
