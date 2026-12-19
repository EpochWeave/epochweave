import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  createNativeExpressionBackend,
  describeDecision,
  evaluateDecision,
  loadWasmExpressionBackend,
  parseDecisionModel,
  RuleEvaluationError,
  versionInForce,
  rulesInForce,
  type ExpressionBackend,
} from '../../src/index';

const dir = fileURLToPath(new URL('../../fixtures/', import.meta.url));
interface Fixture {
  name: string;
  model: unknown;
  cases: { input: Record<string, unknown>; expected: Record<string, unknown> }[];
}
const fixtures: Fixture[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Fixture[]);

let native: ExpressionBackend;
let wasm: ExpressionBackend;
beforeAll(async () => {
  native = createNativeExpressionBackend();
  wasm = await loadWasmExpressionBackend();
});

describe('rules parity (WP-11 acceptance): the same fixtures give identical results in Node and WASM', () => {
  for (const f of fixtures) {
    f.cases.forEach((c, i) => {
      it(`${f.name} #${i + 1}`, () => {
        const model = parseDecisionModel(f.model);
        const n = evaluateDecision(model, c.input, native).result;
        const w = evaluateDecision(model, c.input, wasm).result;
        expect(n).toEqual(c.expected);
        expect(w).toEqual(c.expected);
      });
    });
  }

  it('random arithmetic and comparisons agree across backends (property)', async () => {
    const ops = ['+', '-', '*', '/', '%'];
    await fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), fc.integer({ min: 1, max: 10_000 }), fc.constantFrom(...ops), (a, b, op) => {
        const expr = `a ${op} b`;
        expect(wasm.standard(expr, { a, b })).toEqual(native.standard(expr, { a, b }));
        expect(wasm.unary(`> ${b}`, { $: a })).toBe(native.unary(`> ${b}`, { $: a }));
        expect(wasm.standard('round(a / b * 100) / 100', { a, b })).toEqual(native.standard('round(a / b * 100) / 100', { a, b }));
      }),
      { numRuns: 300 },
    );
  });
});

describe('fractional inputs cross the boundary identically', () => {
  it('decimal context values give bit-identical results (property)', async () => {
    const dec = (scale: number) => fc.integer({ min: -10_000_000, max: 10_000_000 }).map((n) => n / scale);
    await fc.assert(
      fc.property(dec(1000), dec(100).filter((b) => b !== 0), fc.constantFrom('a * b', 'a / b', 'a + b', 'round(a * b, 2)', 'a > b'), (a, b, expr) => {
        expect(wasm.standard(expr, { a, b })).toEqual(native.standard(expr, { a, b }));
      }),
      { numRuns: 1000 },
    );
  });
});

describe('decision models', () => {
  it('rejects malformed models', () => {
    expect(() => parseDecisionModel({ nodes: [], edges: [] })).toThrow(RuleEvaluationError);
    expect(() =>
      parseDecisionModel({
        nodes: [
          { id: 'a', type: 'inputNode' },
          { id: 'b', type: 'outputNode' },
        ],
        edges: [
          { id: 'x', sourceId: 'a', targetId: 'b' },
          { id: 'y', sourceId: 'b', targetId: 'a' },
        ],
      }),
    ).toThrow(/cycle/);
  });

  it('reports the failing expression', () => {
    const model = parseDecisionModel({
      nodes: [
        { id: 'in', type: 'inputNode' },
        { id: 'x', type: 'expressionNode', content: { expressions: [{ key: 'v', value: 'a +* 2' }] } },
        { id: 'out', type: 'outputNode' },
      ],
      edges: [
        { id: 'e1', sourceId: 'in', targetId: 'x' },
        { id: 'e2', sourceId: 'x', targetId: 'out' },
      ],
    });
    expect(() => evaluateDecision(model, { a: 1 }, wasm)).toThrow(RuleEvaluationError);
  });

  it('renders decision tables as plain sentences', () => {
    const first = fixtures[0];
    if (!first) throw new Error('no fixtures');
    const sentences = describeDecision(parseDecisionModel(first.model));
    expect(sentences[0]).toBe('Allowance rate #1: If Grade is greater than 5, then Rate (bp) is 2000.');
    expect(sentences[1]).toBe('Allowance rate #2: If Grade is between 3 and 5, then Rate (bp) is 1500.');
    expect(sentences[2]).toBe('Allowance rate #3: Otherwise: Rate (bp) is 0.');
  });
});

describe('effective dates', () => {
  const versions = [
    { id: 'tbl-2025', group: 'g', effectiveFrom: '2025-07-01' },
    { id: 'tbl-2027', group: 'g', effectiveFrom: '2027-01-01' },
    { id: 'old', group: 'g', effectiveFrom: '2020-01-01', effectiveTo: '2025-06-30' },
    { id: 'off', group: 'g', effectiveFrom: '2026-01-01', enabled: false },
  ];
  it('selects the version in force on a date', () => {
    expect(versionInForce(versions, 'g', '2024-12-31')?.id).toBe('old');
    expect(versionInForce(versions, 'g', '2026-06-30')?.id).toBe('tbl-2025');
    expect(versionInForce(versions, 'g', '2027-01-01')?.id).toBe('tbl-2027');
    expect(versionInForce(versions, 'g', '2019-01-01')).toBeUndefined();
  });
  it('lists every enabled rule in force', () => {
    expect(rulesInForce(versions, 'g', '2026-06-30').map((r) => r.id)).toEqual(['tbl-2025']);
  });
});
