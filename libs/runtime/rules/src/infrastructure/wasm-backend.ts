import { RuleEvaluationError, type ExpressionBackend } from '../application/expression-backend';

/** The wasm-bindgen glue module generated into libs/runtime/rules/pkg (ew_zen.js). */
export interface ZenWasmModule {
  initSync(options: { module: BufferSource | WebAssembly.Module }): unknown;
  zen_eval(kind: string, expression: string, contextJson: string): string;
}

function unwrap(json: string, expression: string): unknown {
  const env = JSON.parse(json) as { ok?: unknown; error?: unknown };
  if ('error' in env) throw new RuleEvaluationError(typeof env.error === 'string' ? env.error : 'expression error', undefined, expression);
  return env.ok ?? null;
}

/**
 * Browser/device backend: our WASM build of the same zen-expression version as the native binding.
 * Give it the glue module and the .wasm bytes (fetched or bundled by the host app).
 */
export function createWasmExpressionBackend(glue: ZenWasmModule, wasmBytes: BufferSource | WebAssembly.Module): ExpressionBackend {
  glue.initSync({ module: wasmBytes });
  return {
    name: 'wasm',
    unary: (expression, context) => unwrap(glue.zen_eval('unary', expression, JSON.stringify(context)), expression) === true,
    standard: (expression, context) => unwrap(glue.zen_eval('standard', expression, JSON.stringify(context)), expression),
  };
}
