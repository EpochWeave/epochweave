import 'reflect-metadata';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import type { Platform } from '@ew/runtime/server';
import { loadConfig } from '../src/config';
import { createWorker } from '../src/nest/create-worker';

/** A platform whose parts only count calls: the module's job is wiring and lifecycle. */
function fakePlatform() {
  const calls: string[] = [];
  const note =
    <T>(name: string, value: T) =>
    () => {
      calls.push(name);
      return Promise.resolve(value);
    };
  const empty = { executeTakeFirst: note('backlog', { waiting: '0', oldest: null }) };
  const backlogQuery = { select: () => ({ where: () => empty }) };
  const pool = { totalCount: 0, idleCount: 0, waitingCount: 0 };
  const platform = {
    events: {
      relay: note('relay', { published: 0, handled: 0, failed: 0 }),
      retryFailed: note('retry', { published: 0, handled: 0, failed: 0 }),
    },
    workflows: { take: note('workflows', { taken: 0, done: Promise.resolve() }), settled: note('settled', undefined) },
    housekeeping: { sweep: note('housekeeping', { events: 0, handled: 0, deliveries: 0, signIns: 0 }) },
    triggers: { fire: note('schedules', 0), heal: note('heal', 0) },
    access: { flush: note('authz', { applied: 0, pending: 0 }) },
    rates: { newestFetchedDay: note('fx', '2999-01-01') },
    refreshRates: note('fx.refresh', { failed: [] }),
    lifecycle: { purgeDue: note('purge', []) },
    sampleData: { runNext: note('sampleData', false) },
    files: { tick: note('files', { handled: 0 }) },
    recalculations: { runNext: note('recalculations', false) },
    db: { system: pool, app: pool, systemDb: { selectFrom: () => backlogQuery } },
    close: note('close', undefined),
  };
  return { platform: platform as unknown as Platform, calls };
}

const config = loadConfig({
  DATABASE_SYSTEM_URL: 'postgres://unused',
  DATABASE_OWNER_URL: 'postgres://unused',
  DATABASE_APP_URL: 'postgres://unused',
  OPENFGA_URL: 'http://unused',
  FX_FETCH: 'on',
  MODULE_REGISTRY: 'modules',
});

describe('WorkerModule', () => {
  it('starts every job on boot, and stops them before the pools close', async () => {
    const { platform, calls } = fakePlatform();
    const app = await createWorker({ platform, config, log: pino({ level: 'silent' }) });
    await new Promise((r) => setTimeout(r, 50));
    for (const job of [
      'relay',
      'workflows',
      'schedules',
      'heal',
      'authz',
      'fx',
      'purge',
      'sampleData',
      'files',
      'recalculations',
      'backlog',
      'housekeeping',
    ])
      expect(calls).toContain(job);
    expect(calls).not.toContain('close');

    await app.close();
    // Runs that are under way are seen through first.
    expect(calls).toContain('settled');
    expect(calls.at(-1)).toBe('close');
    const after = calls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.length).toBe(after);
  });
});
