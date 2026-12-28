import { describe, expect, it } from 'vitest';
import { byLastRun, startedBy, took, type Activity } from '../src/features/workflows/domain/runs';
import { scheduleText } from '../src/features/workflows/domain/workflows';

describe('workflow runs in words', () => {
  it('says how long a run took', () => {
    const run = (finishedAt?: string) =>
      took({ startedAt: '2026-12-01T08:00:00.000Z', ...(finishedAt !== undefined ? { finishedAt } : {}) });
    expect(run()).toBeUndefined();
    expect(run('2026-12-01T08:00:00.400Z')).toBe('under a second');
    expect(run('2026-12-01T08:00:01.000Z')).toBe('1 second');
    expect(run('2026-12-01T08:03:00.000Z')).toBe('3 minutes');
    expect(run('2026-12-01T10:00:00.000Z')).toBe('2 hours');
    expect(run('2026-12-05T08:00:00.000Z')).toBe('4 days');
  });

  it('names who or what started it', () => {
    expect(startedBy({ trigger: { type: 'recordEvent' }, startedBy: { name: 'Amina' } })).toBe('Amina');
    expect(startedBy({ trigger: { type: 'schedule' }, startedBy: { name: 'Amina' } })).toBe('Its schedule');
    expect(startedBy({ trigger: { type: 'moduleEvent' }, startedBy: null })).toBe('The system');
  });

  it('puts what ran last first, and what never ran after it by name', () => {
    const w = (id: string) => ({ id, props: { name: id } });
    const ran = (workflow: string, startedAt: string): [string, Activity] => [
      workflow,
      { workflow, runs: 1, failed: 0, last: { id: 'r', status: 'completed', startedAt } },
    ];
    const activity = new Map([ran('c', '2026-12-01T08:00:00Z'), ran('d', '2026-12-02T08:00:00Z')]);
    expect(byLastRun(['b', 'c', 'a', 'd'].map(w), activity).map((x) => x.id)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('reads plain schedules out and leaves the rest', () => {
    expect(scheduleText('0 8 * * 1-5')).toBe('Every weekday at 08:00');
    expect(scheduleText('30 17 * * *')).toBe('Every day at 17:30');
    expect(scheduleText('0 9 * * 1')).toBe('Every Monday at 09:00');
    expect(scheduleText('0 6 1 * *')).toBe('On day 1 of each month at 06:00');
    expect(scheduleText('*/15 * * * *')).toBe('Every 15 minutes');
    expect(scheduleText('0 * * * *')).toBe('Every hour');
    expect(scheduleText('0 8,12 * * 1,3')).toBeUndefined();
  });
});
