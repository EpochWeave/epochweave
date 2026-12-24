/**
 * Public API of @ew/composer/blueprint: a business system described in people's words, and its
 * compilation into a change set (ADR 0016).
 */
export {
  BLUEPRINT_FIELD_TYPES,
  blueprintSchema,
  blueprintObjectSchema,
  blueprintFieldSchema,
  blueprintFlowSchema,
  blueprintScenarioSchema,
  blueprintStepSchema,
  blueprintRuleSchema,
  blueprintConditionSchema,
  CONDITION_TESTS,
} from './domain/blueprint';
export type {
  Blueprint,
  BlueprintInput,
  BlueprintObject,
  BlueprintField,
  BlueprintFlow,
  BlueprintScenario,
  BlueprintStep,
  BlueprintRule,
  BlueprintAggregateFilter,
  BlueprintCondition,
} from './domain/blueprint';
export { compileBlueprint } from './domain/compile';
export type { Compiled, CompiledObject, Decision, ExistingObject } from './domain/compile';
export { keyOf, sameName } from './domain/keys';
export type { CompiledRule, CompiledCondition } from './domain/rules';
