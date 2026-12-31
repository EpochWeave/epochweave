/**
 * Public API of @ew/shared/utils. Everything not exported here is private.
 */
export { DomainError, ERROR_CODES, isDomainError, toError } from './domain/errors';
export type { ErrorCode } from './domain/errors';
export { Money, currencyExponent, isCurrencyCode, multiplyRound } from './domain/money';
export { uuidv7, isUuid, randomToken, sha256 } from './domain/ids';
export { stableStringify, deepEqual, cloneJson, isRecord, snakeCase, pascalCase } from './domain/json';
export { systemClock, FixedClock, addDays, instantInZone, isoDateInZone } from './domain/clock';
export type { Clock } from './domain/clock';
export { eachApart } from './domain/apart';
