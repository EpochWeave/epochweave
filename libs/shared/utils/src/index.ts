/**
 * Public API of @ew/shared/utils. Everything not exported here is private.
 */
export { DomainError, ERROR_CODES, isDomainError, toError, assertNever, ensure } from './domain/errors';
export type { ErrorCode } from './domain/errors';
export { ok, err, unwrap } from './domain/result';
export type { Result } from './domain/result';
export { Money, sumMoney, currencyExponent, currencyCodes, isCurrencyCode, multiplyRound, CURRENCY_EXPONENT } from './domain/money';
export { uuidv7, isUuid, randomToken, sha256 } from './domain/ids';
export { stableStringify, deepEqual, cloneJson, isRecord, snakeCase, humanize, pascalCase } from './domain/json';
export type { Json } from './domain/json';
export { systemClock, FixedClock, addDays, formatInZone, instantInZone, isoDateInZone } from './domain/clock';
export type { Clock } from './domain/clock';
export { eachApart } from './domain/apart';
