import type { EventBus, RelayResult } from '@ew/platform/events';

export interface RelayLoopOptions {
  /** Pause between rounds when the outbox was empty. */
  readonly idleMs: number;
  /** How often failed deliveries are retried. */
  readonly retryEveryMs: number;
  readonly batch: number;
  readonly onRound?: (r: RelayResult & { retried: boolean }) => void;
  readonly onError: (e: unknown) => void;
}

/**
 * Runs the event relay until stopped: drains the outbox without pausing while there is work,
 * waits when idle, and retries failed deliveries on a timer. Several workers may run at once.
 */
export class RelayLoop {
  private running = false;
  private done: Promise<void> = Promise.resolve();
  private wake: (() => void) | undefined;

  constructor(
    private readonly bus: Pick<EventBus, 'relay' | 'retryFailed'>,
    private readonly opts: RelayLoopOptions,
    private readonly now: () => number = () => Date.now(),
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.done = this.run();
  }

  /** Finish the round in progress, then stop. */
  async stop(): Promise<void> {
    this.running = false;
    this.wake?.();
    await this.done;
  }

  private async run(): Promise<void> {
    let lastRetry = this.now();
    while (this.running) {
      let busy = false;
      try {
        const r = await this.bus.relay(this.opts.batch);
        this.opts.onRound?.({ ...r, retried: false });
        busy = r.published >= this.opts.batch;
        if (this.now() - lastRetry >= this.opts.retryEveryMs) {
          lastRetry = this.now();
          // Retry first, then report: `onRound?.(await …)` would skip the retry when no callback is set.
          const retried = await this.bus.retryFailed();
          this.opts.onRound?.({ ...retried, retried: true });
        }
      } catch (e) {
        this.opts.onError(e);
      }
      if (!busy && this.running) await this.sleep(this.opts.idleMs);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(done, ms);
      function done(): void {
        clearTimeout(t);
        resolve();
      }
      this.wake = done;
    });
  }
}
