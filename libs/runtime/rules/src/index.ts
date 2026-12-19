/**
 * Public API of @ew/runtime/rules: decision models (ZEN expression language) as data.
 */
export { decisionModelSchema, jdmNodeSchema, decisionTableContentSchema, expressionContentSchema } from './domain/jdm';
export type { DecisionModel, JdmNode, JdmEdge, DecisionTableContent, ExpressionContent } from './domain/jdm';
export { getPath, setPath, deepMerge } from './domain/paths';
export { RuleEvaluationError } from './application/expression-backend';
export type { ExpressionBackend } from './application/expression-backend';
export { evaluateDecision, parseDecisionModel } from './application/interpreter';
export type { DecisionResult, NodeTrace } from './application/interpreter';
export { isInForce, rulesInForce, versionInForce } from './application/effective';
export type { EffectiveRule } from './application/effective';
export { describeDecision, describeCondition } from './application/render';
export { createWasmExpressionBackend } from './infrastructure/wasm-backend';
export type { ZenWasmModule } from './infrastructure/wasm-backend';
export { createNativeExpressionBackend } from './infrastructure/native-backend';
export { loadWasmExpressionBackend, rulesPkgDir } from './infrastructure/node-wasm-loader';
