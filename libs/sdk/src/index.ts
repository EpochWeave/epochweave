/**
 * Public API of @ew/sdk: the module SDK used by our official modules and third parties alike.
 * Business logic in a module is data: calculation models evaluated by the logic engine.
 * Test helpers live in @ew/sdk/testing.
 */
export { defineModule } from './domain/define-module';
export type { ModuleDefinition, ModuleDefinitionInput } from './domain/define-module';
export { ModuleValidationError, moduleNamespace } from '@ew/runtime/module-host';
export type { ModuleContext, ModelsPort, ModelHandle } from '@ew/runtime/module-host';
export { moduleManifestSchema, layerOf, MODULE_TIERS } from '@ew/shared/contracts';
export type { ModuleManifest, ModuleTier, Layer, LayerEntry, ComponentDefinition, ComponentPatch, ModelProps } from '@ew/shared/contracts';
// Calculation-model types, for modules that ship or evaluate models.
export { EngineError, money, isMoney } from '@ew/kernel';
export type {
  ModelDefinition,
  ModelElement,
  InputElement,
  ValueElement,
  ParameterElement,
  TableElement,
  FunctionElement,
  CheckElement,
  ExampleElement,
  TypeSpec,
  ValueJson,
  MoneyJson,
  EvaluateOptions,
  Evaluation,
  TraceEntry,
} from '@ew/kernel';
