import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { Kernel, KernelError, loadNativeBackend, loadWasmBackend, type KernelBackend } from '../../src/index';

const vectorsDir = fileURLToPath(new URL('../../../kernel-rs/vectors/', import.meta.url));

interface Vector {
  name: string;
  op: string;
  input: unknown;
  expected: unknown;
}

const vectors: Vector[] = readdirSync(vectorsDir)
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readFileSync(join(vectorsDir, f), 'utf8')) as Vector[]);

let native: KernelBackend;
let wasm: KernelBackend;

beforeAll(async () => {
  const n = loadNativeBackend();
  if (n === null) throw new Error('Native kernel addon not built. Run pnpm kernel:build.');
  native = n;
  wasm = await loadWasmBackend();
});

describe('kernel parity (WP-12 acceptance): golden vectors give identical results on Node addon and WASM', () => {
  it('has vectors', () => {
    expect(vectors.length).toBeGreaterThan(20);
  });

  for (const v of vectors) {
    it(`${v.op}: ${v.name}`, () => {
      const nativeOut = new Kernel(native).raw(v.op, v.input);
      const wasmOut = new Kernel(wasm).raw(v.op, v.input);
      expect(nativeOut).toEqual(v.expected);
      expect(wasmOut).toEqual(v.expected);
    });
  }

  it('random documents: both targets agree and totals equal the sum of lines (property)', async () => {
    const line = fc.record({
      quantity: fc.integer({ min: 1, max: 1_000_000 }).map(String),
      unitPrice: fc.integer({ min: 0, max: 50_000_000 }).map(String),
      taxCodes: fc.subarray(['S', 'R', 'C', 'Z'], { minLength: 1, maxLength: 3 }),
      discountBp: fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: undefined }),
    });
    await fc.assert(
      fc.property(
        fc.array(line, { minLength: 1, maxLength: 8 }),
        fc.boolean(),
        fc.constantFrom('halfUp', 'halfEven', 'down'),
        fc.constantFrom('line', 'document'),
        (lines, inclusive, mode, taxRoundingLevel) => {
          const input = {
            currency: 'XTS',
            pricesIncludeTax: inclusive,
            rounding: { mode },
            taxRoundingLevel,
            taxCategories: [
              { code: 'S', rateBp: 1300 },
              { code: 'R', rateBp: 700 },
              { code: 'C', rateBp: 1000, compound: true },
              { code: 'Z', rateBp: 0 },
            ],
            lines: lines.map((l, i) => ({ id: `L${i}`, ...l })),
          };
          const a = new Kernel(native).raw('document.compute', input);
          const b = new Kernel(wasm).raw('document.compute', input);
          expect(a).toEqual(b);
          const res = new Kernel(wasm).call('document.compute', input);
          const sum = res.lines.reduce((acc, l) => acc + BigInt(l.total), 0n);
          expect(BigInt(res.total)).toBe(sum);
          for (const l of res.lines) expect(BigInt(l.net) + BigInt(l.tax)).toBe(BigInt(l.total));
        },
      ),
      { numRuns: 300 },
    );
  });

  it('typed call raises KernelError with the kernel code', () => {
    const k = new Kernel(wasm);
    expect(() => k.call('stock.cost', { method: 'fifo', movements: [{ kind: 'issue', id: 'I', quantity: '1' }] })).toThrow(KernelError);
    try {
      k.call('stock.cost', { method: 'fifo', movements: [{ kind: 'issue', id: 'I', quantity: '1' }] });
    } catch (e) {
      expect(e instanceof KernelError && e.code).toBe('INSUFFICIENT_STOCK');
    }
  });
});
