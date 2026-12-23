import { describe, expect, it } from 'vitest';
import { PeriodicTask } from '../src/periodic-task';

describe('PeriodicTask', () => {
  it('repeats, survives errors, and stops after the run in progress', async () => {
    let runs = 0;
    const errors: unknown[] = [];
    const task = new PeriodicTask(
      () => {
        runs++;
        return runs === 2 ? Promise.reject(new Error('boom')) : Promise.resolve();
      },
      5,
      (e) => errors.push(e),
    );
    task.start();
    await new Promise((r) => setTimeout(r, 60));
    await task.stop();
    const after = runs;
    await new Promise((r) => setTimeout(r, 30));
    expect(after).toBeGreaterThanOrEqual(3);
    expect(runs).toBe(after);
    expect(errors).toHaveLength(1);
  });
});
