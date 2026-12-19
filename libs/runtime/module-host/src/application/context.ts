import type { KernelOp, KernelOps } from '@ew/kernel';

/** Kernel building blocks, reached only through the host. Modules never load the kernel themselves. */
export interface KernelPort {
  call<O extends KernelOp>(op: O, input: KernelOps[O]['input']): KernelOps[O]['output'];
}

/** A decision model (rule) visible to the module after layer resolution: module and tenant rules alike. */
export interface RuleHandle {
  readonly id: string;
  readonly name: string;
  readonly group: string | undefined;
  readonly kind: string;
  readonly effectiveFrom: string | undefined;
  readonly effectiveTo: string | undefined;
  /** Layer that defined it: "module:payroll", "tenant", ... */
  readonly definedBy: string;
  evaluate(input: Record<string, unknown>): Record<string, unknown>;
  /** Plain sentences for the owner. */
  describe(): string[];
}

export interface RulesPort {
  /** Every enabled rule of a group in force on `date` (YYYY-MM-DD), from all layers. */
  inForce(group: string, date: string): RuleHandle[];
  /** The one version of a group in force on `date` (latest effectiveFrom not after it). */
  versionInForce(group: string, date: string): RuleHandle | undefined;
  byId(id: string): RuleHandle | undefined;
}

/** What the host gives a module at runtime. Grows with released capabilities (records, events, ...). */
export interface ModuleContext {
  readonly tenantId: string;
  readonly kernel: KernelPort;
  readonly rules: RulesPort;
}
