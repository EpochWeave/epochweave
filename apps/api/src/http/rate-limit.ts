import { DomainError } from '@ew/shared/utils';

/** Fixed-window limiter per key. In-memory for one process; Valkey backs it when scaled out. */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  hit(key: string): void {
    const t = this.now();
    const w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      this.windows.set(key, { start: t, count: 1 });
      if (this.windows.size > 100_000) this.prune(t);
      return;
    }
    w.count++;
    if (w.count > this.limit) {
      throw new DomainError('RATE_LIMITED', 'Too many attempts; wait a minute and try again', {
        retryAfterSeconds: Math.ceil((w.start + this.windowMs - t) / 1000),
      });
    }
  }

  private prune(t: number): void {
    for (const [k, w] of this.windows) if (t - w.start >= this.windowMs) this.windows.delete(k);
  }
}
