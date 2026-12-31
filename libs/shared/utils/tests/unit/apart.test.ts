import { expect, it } from 'vitest';
import { eachApart } from '../../src';

it('gives each its turn when one fails, and then says what failed first', async () => {
  const done: number[] = [];
  const work = (n: number): Promise<void> => {
    if (n % 2 === 0) return Promise.reject(new Error(`no ${String(n)}`));
    done.push(n);
    return Promise.resolve();
  };
  await expect(eachApart([1, 2, 3, 4, 5], work)).rejects.toThrow('no 2');
  expect(done).toEqual([1, 3, 5]);
  await expect(eachApart([7], work)).resolves.toBeUndefined();
});
