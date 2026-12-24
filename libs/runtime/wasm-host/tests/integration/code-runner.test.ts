import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CodeRunner } from '../../src';

let runner: CodeRunner;
beforeAll(async () => {
  runner = await CodeRunner.create();
});
afterAll(() => runner.close());
const fails = async (source: string, input: unknown = null, timeoutMs = 300): Promise<string> => {
  try {
    await runner.run(source, input, { timeoutMs });
    return 'OK';
  } catch (e) {
    return (e as Error).message;
  }
};

describe('code runner', () => {
  it('runs a function body over the input and returns JSON', async () => {
    expect(
      await runner.run(
        'return { total: input.lines.reduce((s, l) => s + l.q, 0), first: input.lines[0].name };',
        {
          lines: [
            { q: 2, name: 'a' },
            { q: 3, name: 'b' },
          ],
        },
        { timeoutMs: 500 },
      ),
    ).toEqual({
      total: 5,
      first: 'a',
    });
    expect(await runner.run('', null, { timeoutMs: 100 })).toBeNull();
  });

  it('input cannot break out of its string', async () => {
    const evil = '"); throw new Error("escaped"); ("';
    expect(await runner.run('return input.s;', { s: evil }, { timeoutMs: 100 })).toBe(evil);
  });

  it('has no platform: no require, no fetch, no process, no files', async () => {
    expect(
      await runner.run('return [typeof require, typeof fetch, typeof process, typeof globalThis.std, typeof globalThis.os];', null, {
        timeoutMs: 100,
      }),
    ).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
  });

  it('stops endless loops within the deadline and reports errors', async () => {
    const t = Date.now();
    expect(await fails('while (true) {}')).toMatch(/ran longer than 300 ms/);
    expect(Date.now() - t).toBeLessThan(2000);
    expect(await fails('throw new TypeError("bad input")')).toBe('The code failed: TypeError: bad input');
    expect(await fails('return {')).toMatch(/^The code failed: SyntaxError/);
  });

  it('a memory bomb is stopped by the memory limit or, at the latest, just after its deadline', async () => {
    const t = Date.now();
    expect(await fails('const a = []; while (true) a.push("x".repeat(1e6) + a.length);', null, 1000)).toMatch(
      /too much memory|ran longer than 1000 ms/,
    );
    expect(Date.now() - t).toBeLessThan(3000);
    // The sandbox still works after a thread was thrown away.
    expect(await runner.run('return 1 + 1;', null, { timeoutMs: 500 })).toBe(2);
  });
});
