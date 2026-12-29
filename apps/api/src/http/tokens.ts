/** Injection tokens. Explicit tokens, so wiring never depends on emitted type metadata. */
export const PLATFORM = Symbol('Platform');
export const CONFIG = Symbol('ApiConfig');
export const AUTH_LIMITER = Symbol('AuthRateLimiter');
/** Opening public pages, per sender; sending from them, per sender; and everything sent from one page. */
export const PAGE_READS = Symbol('PageReads');
export const PAGE_SENDS = Symbol('PageSends');
export const PAGE_TOTAL = Symbol('PageTotal');
export const COMMAND_LIMITS = Symbol('CommandLimits');
export const ERROR_LOG = Symbol('ErrorLog');
