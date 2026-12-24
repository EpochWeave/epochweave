import {
  ENGINE_ABI,
  type CheckResult,
  type Diagnostic,
  type EngineErrorCode,
  type EvaluateOptions,
  type Evaluation,
  type ModelDefinition,
  type TestRun,
  type TypeSpec,
  type ValueJson,
} from '../domain/model';

/** A compiled engine host. Production and CI use WebAssembly; `dev-cli` exists only for local machines without the wasm32 target. */
export interface EngineBackend {
  readonly name: 'wasm' | 'dev-cli';
  calculate(op: string, inputJson: string): string;
}

/** A model the engine refused or a calculation that failed, with where it happened. */
export class EngineError extends Error {
  override readonly name = 'EngineError';
  readonly code: EngineErrorCode;
  readonly element: string | undefined;
  readonly span: [number, number] | undefined;
  readonly item: number | undefined;
  /** All problems, when a model does not compile. */
  readonly diagnostics: Diagnostic[];

  constructor(d: Diagnostic & { diagnostics?: Diagnostic[] }) {
    super(d.element !== undefined ? `${d.element}: ${d.message}` : d.message);
    this.code = d.code;
    this.element = d.element;
    this.span = d.span;
    this.item = d.item;
    this.diagnostics = d.diagnostics ?? [];
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toError(raw: unknown): EngineError {
  if (isRecord(raw) && typeof raw['message'] === 'string') {
    return new EngineError(raw as unknown as Diagnostic & { diagnostics?: Diagnostic[] });
  }
  return new EngineError({ code: 'INTERNAL', message: 'malformed engine error' });
}

/** Typed facade over the engine. Every method is synchronous and deterministic. */
export class Engine {
  constructor(readonly backend: EngineBackend) {}

  private send<T>(op: string, request: unknown): T {
    const env: unknown = JSON.parse(this.backend.calculate(op, JSON.stringify(request)));
    if (isRecord(env) && 'ok' in env) return env['ok'] as T;
    if (isRecord(env) && 'error' in env) throw toError(env['error']);
    throw new EngineError({ code: 'INTERNAL', message: `malformed engine response to ${op}` });
  }

  /** Parse and type-check a model. Never throws for model problems; they come back as diagnostics. */
  check(model: ModelDefinition): CheckResult {
    return this.send<CheckResult>('model.check', { model });
  }

  evaluate(model: ModelDefinition, input: Record<string, ValueJson>, options: EvaluateOptions = {}): Evaluation {
    return this.send<Evaluation>('model.evaluate', { model, input, ...options });
  }

  /** Evaluate many inputs with one compilation. Each result is either outputs or an error. */
  evaluateMany(
    model: ModelDefinition,
    inputs: Record<string, ValueJson>[],
    options: Omit<EvaluateOptions, 'trace'> = {},
  ): ({ outputs: Record<string, ValueJson> } | { error: EngineError })[] {
    const r = this.send<{ results: unknown[] }>('model.evaluateMany', { model, inputs, ...options });
    return r.results.map((x) => {
      if (isRecord(x) && isRecord(x['ok'])) return { outputs: x['ok']['outputs'] as Record<string, ValueJson> };
      return { error: toError(isRecord(x) ? x['error'] : undefined) };
    });
  }

  /** Run the model's own examples. */
  test(model: ModelDefinition): TestRun {
    return this.send<TestRun>('model.test', { model });
  }

  /** Evaluate one formula, for formula bars and previews. */
  evaluateFormula(
    formula: string,
    variables: Record<string, { type: TypeSpec; value: ValueJson }> = {},
    options: Omit<EvaluateOptions, 'trace'> = {},
  ): { value: ValueJson; type: unknown } {
    return this.send('formula.evaluate', { formula, variables, ...options });
  }

  /** Throws when the compiled engine speaks a different ABI than these bindings. */
  assertAbi(): void {
    const { abi } = this.send<{ abi: number }>('abi.version', {});
    if (abi !== ENGINE_ABI) throw new EngineError({ code: 'INTERNAL', message: `engine ABI ${abi}, bindings expect ${ENGINE_ABI}` });
  }
}
