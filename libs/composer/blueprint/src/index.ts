/**
 * Public API of @ew/composer/blueprint: a business system described in people's words, and its
 * compilation into a change set (ADR 0016).
 */
export { BLUEPRINT_FIELD_TYPES, blueprintChangesSchema, blueprintRecordsSchema, blueprintSchema } from './domain/blueprint';
export type {
  Blueprint,
  BlueprintInput,
  BlueprintObject,
  BlueprintField,
  BlueprintStep,
  BlueprintRule,
  BlueprintCondition,
  BlueprintCalculation,
  BlueprintChanges,
  BlueprintLimit,
  BlueprintRequirement,
  BlueprintDocument,
  BlueprintFilter,
  BlueprintReport,
  BlueprintWorkflow,
  BlueprintWorkflowStep,
} from './domain/blueprint';
export { changeBlueprint } from './domain/changes';
export { compileBlueprint } from './domain/compile';
export type { Compiled, CompiledObject, Decision, ExistingObject } from './domain/compile';
export { keyOf, sameName } from './domain/keys';
export type { CompiledCondition } from './domain/rules';
