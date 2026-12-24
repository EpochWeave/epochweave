/**
 * The TypeScript bindings against the real engine build: every conformance model passes its
 * examples, and errors surface as EngineError with their location.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createNodeEngine, EngineError, money, type Engine, type ModelDefinition } from '../../src';

const conformance = fileURLToPath(new URL('../../../kernel-rs/conformance/', import.meta.url));
const models = readdirSync(conformance).filter((f) => f.endsWith('.json') && f !== 'diagnostics.json');

let engine: Engine;
beforeAll(async () => {
  engine = await createNodeEngine();
});

describe('conformance models through the bindings', () => {
  it.each(models)('%s passes its examples', (file) => {
    const model = JSON.parse(readFileSync(join(conformance, file), 'utf8')) as ModelDefinition;
    const run = engine.test(model);
    expect(run.results.filter((r) => !r.passed)).toEqual([]);
    expect(run.passed).toBe(true);
  });
});

describe('engine API', () => {
  const model: ModelDefinition = {
    elements: [
      { kind: 'input', name: 'lines', type: { list: { record: { amount: 'money' } } } },
      { kind: 'value', name: 'total', formula: 'SUM(lines, l => l.amount)' },
      { kind: 'value', name: 'average', formula: 'total / COUNT(lines)' },
    ],
  };

  it('evaluates exactly and explains every value', () => {
    const r = engine.evaluate(model, { lines: [{ amount: money('0.10', 'USD') }, { amount: money('0.20', 'USD') }] }, { trace: true });
    expect(r.outputs['total']).toEqual(money('0.3', 'USD'));
    expect(r.trace?.map((t) => t.element)).toEqual(['total', 'average']);
  });

  it('reports a failing formula with its element', () => {
    try {
      engine.evaluate(model, { lines: [] });
      expect.fail('expected an error');
    } catch (e) {
      expect(e).toBeInstanceOf(EngineError);
      const err = e as EngineError;
      expect(err.code).toBe('EVALUATION');
      expect(err.element).toBe('average');
      expect(err.span).toBeDefined();
    }
  });

  it('returns diagnostics for an invalid model instead of throwing', () => {
    const r = engine.check({ elements: [{ kind: 'value', name: 'a', formula: 'b * 2' }] });
    expect(r.valid).toBe(false);
    expect(r.diagnostics[0]?.message).toContain('unknown name');
  });

  it('refuses to evaluate an invalid model', () => {
    expect(() => engine.evaluate({ elements: [{ kind: 'value', name: 'a', formula: '1 +' }] }, {})).toThrow(EngineError);
  });

  it('evaluates many inputs with one compilation', () => {
    const r = engine.evaluateMany(model, [{ lines: [{ amount: money('1', 'USD') }] }, { lines: [] }]);
    const [first, second] = r;
    expect(first && 'outputs' in first ? first.outputs['average'] : undefined).toEqual(money('1', 'USD'));
    expect(second !== undefined && 'error' in second).toBe(true);
  });

  it('evaluates a single formula for previews', () => {
    const r = engine.evaluateFormula('ROUND(x / 3, 0.01, "half-even")', { x: { type: 'number', value: '1' } });
    expect(r.value).toBe('0.33');
  });
});
