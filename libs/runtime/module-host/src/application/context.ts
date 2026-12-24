import type { EvaluateOptions, Evaluation, ModelDefinition, TestRun, ValueJson } from '@ew/kernel';

/**
 * A calculation model visible to a module after layer resolution: the module's own model with every
 * patch from rule packs and the tenant applied. Business logic lives here as data; modules only map
 * their inputs and outputs.
 */
export interface ModelHandle {
  readonly id: string;
  readonly name: string;
  readonly group: string | undefined;
  readonly purpose: 'calculation' | 'validation' | 'routing';
  readonly effectiveFrom: string | undefined;
  readonly effectiveTo: string | undefined;
  /** Layer that defined it: "module:fixture-calc", "tenant", ... */
  readonly definedBy: string;
  /** Every layer that contributed to the effective model, lowest first. */
  readonly layers: readonly string[];
  readonly definition: ModelDefinition;
  /** Names of the model's declared inputs. */
  readonly inputNames: readonly string[];
  evaluate(input: Record<string, ValueJson>, options?: EvaluateOptions): Evaluation;
  /** Run the model's own examples. */
  test(): TestRun;
}

export interface ModelsPort {
  /** Every enabled model of a group in force on `date` (YYYY-MM-DD), from all layers. */
  inForce(group: string, date: string): ModelHandle[];
  /** The one version of a group in force on `date` (latest effectiveFrom not after it). */
  versionInForce(group: string, date: string): ModelHandle | undefined;
  byId(id: string): ModelHandle | undefined;
}

/** What the host gives a module at runtime. Grows with released capabilities (records, events, ...). */
export interface ModuleContext {
  readonly tenantId: string;
  readonly models: ModelsPort;
}
