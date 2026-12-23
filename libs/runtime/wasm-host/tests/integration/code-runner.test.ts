import { beforeAll, describe, expect, it } from 'vitest';
import { CodeRunner } from '../../src';

let runner: CodeRunner;
beforeAll(async () => {
  runner = await CodeRunner.create();
});
const fails = (source: string, input: unknown = null, timeoutMs = 300): string => {
  try {
    runner.run(source, input, { timeoutMs });
    return 'OK';
  } catch (e) {
    return (e as Error).message;
  }
};

describe('code runner', () => {
  it('runs a function body over the input and returns JSON', () => {
    expect(
      runner.run(
        'return { total: input.lines.reduce((s, l) => s + l.q, 0), first: input.lines[0].name };',
        {
          lines: [
            { q: 2, name: 'a' },
            { q: 3, name: 'b' },
          ],
        },
        { timeoutMs: 500 },
      ),
    ).toEqual({ total: 5, first: 'a' });
    expect(runner.run('', null, { timeoutMs: 100 })).toBeNull();
  });

  it('input cannot break out of its string', () => {
    const evil = '"); throw new Error("escaped"); ("';
    expect(runner.run('return input.s;', { s: evil }, { timeoutMs: 100 })).toBe(evil);
  });

  it('has no platform: no require, no fetch, no process, no files', () => {
    expect(
      runner.run('return [typeof require, typeof fetch, typeof process, typeof globalThis.std, typeof globalThis.os];', null, {
        timeoutMs: 100,
      }),
    ).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
  });

  it('stops endless loops, memory bombs and reports errors', () => {
    const t = Date.now();
    expect(fails('while (true) {}')).toMatch(/ran longer than 300 ms/);
    expect(Date.now() - t).toBeLessThan(2000);
    expect(fails('const a = []; while (true) a.push("x".repeat(1e6));', null, 5000)).toMatch(/too much memory|longer/);
    expect(fails('throw new TypeError("bad input")')).toBe('The code failed: TypeError: bad input');
    expect(fails('return {')).toMatch(/^The code failed: SyntaxError/);
  });
});
