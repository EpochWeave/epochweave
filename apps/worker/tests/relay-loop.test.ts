import { describe, expect, it } from 'vitest';
import type { RelayResult } from '@ew/platform/events';
import { RelayLoop } from '../src/relay-loop';

function fakeBus(rounds: number[]) {
  const calls = { relay: 0, retry: 0 };
  return {
    calls,
    bus: {
      relay: (): Promise<RelayResult> => {
        calls.relay++;
        const published = rounds.shift() ?? 0;
        return Promise.resolve({ published, handled: published, failed: 0 });
      },
      retryFailed: (): Promise<RelayResult> => {
        calls.retry++;
        return Promise.resolve({ published: 0, handled: 0, failed: 0 });
      },
    },
  };
}

describe('RelayLoop', () => {
  it('drains full batches back to back, then idles, and stops cleanly', async () => {
    const { bus, calls } = fakeBus([10, 10, 3]);
    const seen: number[] = [];
    const loop = new RelayLoop(bus, {
      idleMs: 10_000,
      retryEveryMs: 1_000_000,
      batch: 10,
      onRound: (r) => seen.push(r.published),
      onError: () => undefined,
    });
    loop.start();
    await new Promise((r) => setTimeout(r, 50));
    await loop.stop();
    expect(seen).toEqual([10, 10, 3]);
    expect(calls.relay).toBe(3);
  });

  it('retries failed deliveries on its timer and survives errors', async () => {
    let t = 0;
    const errors: unknown[] = [];
    const { bus, calls } = fakeBus([]);
    const failing = { ...bus, relay: () => (++t === 1 ? Promise.reject(new Error('db down')) : bus.relay()) };
    const loop = new RelayLoop(failing, { idleMs: 10, retryEveryMs: 1000, batch: 10, onError: (e) => errors.push(e) }, () => t * 1000);
    loop.start();
    await new Promise((r) => setTimeout(r, 80));
    await loop.stop();
    expect(errors).toHaveLength(1);
    expect(calls.retry).toBeGreaterThan(0);
  });
});
