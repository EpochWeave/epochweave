/** Injection tokens. Explicit tokens, so wiring never depends on emitted type metadata. */
export const PLATFORM = Symbol('Platform');
export const CONFIG = Symbol('ApiConfig');
export const AUTH_LIMITER = Symbol('AuthRateLimiter');
export const COMMAND_LIMITS = Symbol('CommandLimits');
export const ERROR_LOG = Symbol('ErrorLog');
