import type { Engine, ModelDefinition, ValueJson } from '@ew/kernel';
import { expressionModel, type EngineType } from '@ew/shared/contracts';
import { DomainError, type Clock } from '@ew/shared/utils';
import { Scope } from '../domain/variables';

/**
 * A value with only what its type names. Records also hold what no formula can read (photos, files,
 * structured data), and the engine refuses a value that has more than its type.
 */
function readable(type: EngineType | undefined, value: unknown): unknown {
  if (type === undefined || typeof type === 'string' || typeof value !== 'object' || value === null) return value;
  if ('list' in type) return Array.isArray(value) ? value.map((v) => readable(type.list, v)) : value;
  const known = Object.entries(value).filter(([k]) => k in type.record);
  return Object.fromEntries(known.map(([k, v]) => [k, readable(type.record[k], v)]));
}

/** Works out the formulas in triggers and steps. */
export class Formulas {
  constructor(
    private readonly engine: Engine,
    private readonly clock: Clock,
  ) {}

  /** Today, as formulas see it. */
  today(): string {
    return this.clock.now().toISOString().slice(0, 10);
  }

  /** Evaluate a formula with the variables in scope. */
  evaluate(formula: string, scope: Scope): Promise<unknown> {
    const { model, output } = expressionModel(formula, scope.types);
    try {
      const r = this.engine.evaluate(
        model as unknown as ModelDefinition,
        Object.fromEntries(Object.keys(scope.types).map((k) => [k, readable(scope.types[k], scope.values[k] ?? null) as ValueJson])),
        {
          asOf: this.today(),
        },
      );
      return Promise.resolve(r.outputs[output] ?? null);
    } catch (e) {
      return Promise.reject(
        new DomainError('VALIDATION_FAILED', `The formula ${formula} failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }
  }

  /** The engine type of a formula in a scope (undefined if it does not check). */
  typeOf(formula: string, scope: Scope): EngineType | undefined {
    const { model, output } = expressionModel(formula, scope.types);
    const r = this.engine.check(model as unknown as ModelDefinition);
    return r.valid ? (r.types?.[output] as EngineType | undefined) : undefined;
  }
}
