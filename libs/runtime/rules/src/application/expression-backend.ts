/**
 * Port to the ZEN expression engine. Two adapters exist: the native Node binding (server) and our
 * WASM build of the same zen-expression version (browser, mobile, offline). They must agree exactly;
 * the parity suite runs every rules fixture through both.
 */
export interface ExpressionBackend {
  readonly name: 'native' | 'wasm';
  /** Unary expression ("> 3", "'A','B'", "[1..10]") tested against `context.$`. */
  unary(expression: string, context: Record<string, unknown>): boolean;
  /** Standard expression returning a JSON value. */
  standard(expression: string, context: Record<string, unknown>): unknown;
}

/** An expression failed to parse or evaluate. */
export class RuleEvaluationError extends Error {
  override readonly name = 'RuleEvaluationError';
  constructor(
    message: string,
    readonly nodeId?: string,
    readonly expression?: string,
  ) {
    super(message);
  }
}
