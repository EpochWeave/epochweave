import { createRequire } from 'node:module';
import type { ExpressionBackend } from '../application/expression-backend';

interface ZenNative {
  evaluateExpressionSync(expression: string, context?: unknown): unknown;
  evaluateUnaryExpressionSync(expression: string, context: unknown): boolean;
}

function isZenNative(x: unknown): x is ZenNative {
  return (
    typeof x === 'object' &&
    x !== null &&
    typeof (x as { evaluateExpressionSync?: unknown }).evaluateExpressionSync === 'function' &&
    typeof (x as { evaluateUnaryExpressionSync?: unknown }).evaluateUnaryExpressionSync === 'function'
  );
}

/** Server backend: the native ZEN binding (@gorules/zen-engine, MIT), used unmodified. */
export function createNativeExpressionBackend(): ExpressionBackend {
  const mod: unknown = createRequire(import.meta.url)('@gorules/zen-engine');
  if (!isZenNative(mod)) throw new Error('@gorules/zen-engine does not expose the expression API');
  return {
    name: 'native',
    unary: (expression, context) => mod.evaluateUnaryExpressionSync(expression, context),
    standard: (expression, context) => mod.evaluateExpressionSync(expression, context),
  };
}
