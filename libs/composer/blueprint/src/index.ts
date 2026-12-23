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
} from './domain/blueprint';
export type {
  Blueprint,
  BlueprintInput,
  BlueprintObject,
  BlueprintField,
  BlueprintFlow,
  BlueprintScenario,
  BlueprintStep,
} from './domain/blueprint';
export { compileBlueprint } from './domain/compile';
export type { Compiled, CompiledObject, Decision, ExistingObject } from './domain/compile';
export { keyOf, sameName } from './domain/keys';
