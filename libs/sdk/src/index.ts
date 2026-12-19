/**
 * Public API of @ew/sdk: the module SDK used by our official modules and third parties alike.
 * Test helpers live in @ew/sdk/testing.
 */
export { defineModule } from './domain/define-module';
export type { ModuleDefinition, ModuleDefinitionInput } from './domain/define-module';
export { parallelDecision } from './domain/jdm-builders';
export type { TableSpec, TableColumn, ExpressionSpec } from './domain/jdm-builders';
export { ModuleValidationError, moduleNamespace } from '@ew/runtime/module-host';
export type { ModuleContext, KernelPort, RulesPort, RuleHandle } from '@ew/runtime/module-host';
export { moduleManifestSchema, layerOf, MODULE_TIERS } from '@ew/shared/contracts';
export type { ModuleManifest, ModuleTier, Layer, LayerEntry, ComponentDefinition, ComponentPatch } from '@ew/shared/contracts';
// Kernel operation types, for modules that call kernel building blocks through ctx.kernel.
export type { KernelOps, KernelOp, IntString, Rounding, RoundingMode, Band, Adjustment } from '@ew/kernel';
export { KernelError } from '@ew/kernel';
