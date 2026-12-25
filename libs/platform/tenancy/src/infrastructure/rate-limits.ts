import { DomainError, type Clock } from '@ew/shared/utils';
import { sql } from 'kysely';
import type { TenantDatabase } from './database';

/** Where a key stands after a hit. */
export interface RateLimitState {
  readonly allowed: boolean;
  readonly limit: number;
  /** Hits left before refusals start (0 when refused). */
  readonly remaining: number;
  /** Seconds until the current window ends. */
  readonly resetSeconds: number;
  /** When refused: seconds until a hit would be allowed again. */
  readonly retryAfterSeconds: number;
}

/** Counts hits per key in fixed windows; callers read a sliding estimate (ADR 0028). */
export interface RateLimitStore {
  hit(key: string, limit: number, windowMs: number): Promise<RateLimitState>;
}

/**
 * Where a key stands (ADR 0028). The estimate is this window's hits plus the previous window's,
 * weighted by how much of it still overlaps the last `windowMs`; a burst at a window edge cannot
 * double the limit. `cur` and `prev` are counts after the hit (a refused hit is not counted).
 */
export function slidingState(
  cur: number,
  prev: number,
  startedMs: number,
  nowMs: number,
  limit: number,
  windowMs: number,
  allowed: boolean,
): RateLimitState {
  const elapsed = Math.min(Math.max(nowMs - startedMs, 0), windowMs);
  const estimate = prev * (1 - elapsed / windowMs) + cur;
  const toEnd = startedMs + windowMs - nowMs;
  const resetSeconds = Math.max(1, Math.ceil(toEnd / 1000));
  if (allowed) return { allowed, limit, remaining: Math.max(0, Math.floor(limit - estimate)), resetSeconds, retryAfterSeconds: 0 };
  // The next hit fits when prev·(1 − t/w) + cur + 1 ≤ limit: later in this window, or in the next,
  // where this window's count becomes the previous one.
  let waitMs: number;
  if (cur + 1 <= limit && prev > 0) waitMs = windowMs * (1 - (limit - cur - 1) / prev) - elapsed;
  else waitMs = toEnd + (cur > 0 ? Math.max(0, windowMs * (1 - (limit - 1) / cur)) : 0);
  return { allowed, limit, remaining: 0, resetSeconds, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) };
}

const windowStart = (nowMs: number, windowMs: number): number => Math.floor(nowMs / windowMs) * windowMs;

/** One process only: tests and single-instance development (`RATE_LIMIT_STORE=memory`). */
export class MemoryRateLimits implements RateLimitStore {
  private readonly keys = new Map<string, { start: number; count: number; prev: number }>();

  constructor(private readonly clock: Clock) {}

  hit(key: string, limit: number, windowMs: number): Promise<RateLimitState> {
    const now = this.clock.now().getTime();
    const start = windowStart(now, windowMs);
    const k = this.keys.get(key);
    let cur = 0;
    let prev = 0;
    if (k?.start === start) {
      cur = k.count;
      prev = k.prev;
    } else if (k?.start === start - windowMs) prev = k.count;
    const allowed = prev * (1 - (now - start) / windowMs) + cur + 1 <= limit;
    if (allowed) cur++;
    this.keys.set(key, { start, count: cur, prev });
    if (this.keys.size > 100_000) {
      for (const [kk, v] of this.keys) if (v.start < start - windowMs) this.keys.delete(kk);
    }
    return Promise.resolve(slidingState(cur, prev, start, now, limit, windowMs, allowed));
  }
}

/** Shared by every instance: one atomic upsert per hit on an UNLOGGED table (ADR 0028). */
export class PostgresRateLimits implements RateLimitStore {
  private hits = 0;

  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock,
  ) {}

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitState> {
    if (!Number.isInteger(windowMs) || windowMs < 1000)
      throw new DomainError('VALIDATION_FAILED', 'A rate-limit window is at least a second');
    const now = this.clock.now();
    const r = (
      await sql<{ cur: number; prev: number; started: Date; allowed: boolean }>`
        SELECT cur, prev, started, allowed FROM ew.rate_hit(${key}, ${limit}, ${windowMs}, ${now.toISOString()})`.execute(this.db.appDb)
    ).rows[0];
    if (!r) throw new Error('rate_hit returned no row');
    // Now and then, forget keys idle for a day.
    if (++this.hits % 1000 === 0) void this.prune(now).catch(() => undefined);
    return slidingState(r.cur, r.prev, new Date(r.started).getTime(), now.getTime(), limit, windowMs, r.allowed);
  }

  async prune(now: Date = this.clock.now()): Promise<number> {
    const r = await this.db.appDb
      .deleteFrom('ew.rate_limits')
      .where('window_start', '<', new Date(now.getTime() - 86_400_000))
      .executeTakeFirst();
    return Number(r.numDeletedRows);
  }
}

/** Refuse with 429 and when to retry, as one shape for every caller. */
export function refuseIfLimited(state: RateLimitState, message: string): RateLimitState {
  if (!state.allowed) throw new DomainError('RATE_LIMITED', message, { retryAfterSeconds: state.retryAfterSeconds, limit: state.limit });
  return state;
}
