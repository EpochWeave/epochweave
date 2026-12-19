import { z } from 'zod';

/**
 * The metadata model. Every customizable part of a workspace is a *component* with a stable id.
 * Components are contributed by layers (platform -> modules in dependency order -> tenant) and
 * resolved into one effective definition per id. See docs/adr/0004-layered-metadata.md.
 */

export const IDENT = /^[a-z][a-zA-Z0-9]{0,39}$/;
export const NAMESPACE = /^[a-z][a-z0-9]{0,19}$/;

export const identSchema = z.string().regex(IDENT, 'camelCase identifier, max 40 chars');
/** Object keys are namespaced by the layer that defines them: "ledger.journalEntry", "custom.unit". */
export const objectKeySchema = z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/, 'namespace.objectName');

export const FIELD_TYPES = [
  'text',
  'longText',
  'integer',
  'decimal',
  'money',
  'boolean',
  'date',
  'datetime',
  'select',
  'multiSelect',
  'email',
  'phone',
  'url',
  'relation',
  'status',
  'json',
] as const;
export const fieldTypeSchema = z.enum(FIELD_TYPES);
export type FieldType = z.infer<typeof fieldTypeSchema>;

export const OWNERSHIP = ['locked', 'customizable', 'tenantOwned'] as const;
export const ownershipSchema = z.enum(OWNERSHIP);
/** locked: only the defining layer may change it. customizable: higher layers may override it.
 * tenantOwned: the tenant's value always wins, including across module upgrades. */
export type Ownership = z.infer<typeof ownershipSchema>;

export const selectOptionSchema = z.object({
  id: z.string().min(1).max(60),
  label: z.string().min(1).max(120),
  color: z.string().max(20).optional(),
});

export const fieldPropsSchema = z.object({
  object: objectKeySchema,
  key: identSchema,
  type: fieldTypeSchema,
  label: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
  defaultValue: z.unknown().optional(),
  options: z.array(selectOptionSchema).optional(),
  /** relation target object key (many-to-one). */
  target: objectKeySchema.optional(),
  /** money: fixed currency, or omitted for per-record currency. */
  currency: z.string().length(3).optional(),
  /** decimal: digits after the point. */
  scale: z.number().int().min(0).max(12).optional(),
  maxLength: z.number().int().min(1).max(100_000).optional(),
  hidden: z.boolean().optional(),
  readOnly: z.boolean().optional(),
});
export type FieldProps = z.infer<typeof fieldPropsSchema>;

export const objectPropsSchema = z.object({
  key: objectKeySchema,
  labelSingular: z.string().min(1).max(120),
  labelPlural: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  icon: z.string().max(40).optional(),
  titleField: identSchema.optional(),
  /** Status flow component id attached to this object's `status` field. */
  flow: z.string().optional(),
  hidden: z.boolean().optional(),
  /** true for typed tables owned by an official module's SQL migrations (no generated DDL). */
  managedStorage: z.boolean().optional(),
});
export type ObjectProps = z.infer<typeof objectPropsSchema>;

/** Elements of views, forms and menus merge element by element using these ids. */
export const viewElementSchema = z.object({
  id: z.string().min(1).max(80),
  field: identSchema.optional(),
  label: z.string().max(120).optional(),
  width: z.number().int().min(40).max(1200).optional(),
  hidden: z.boolean().optional(),
  position: z.number().optional(),
});
export type ViewElement = z.infer<typeof viewElementSchema>;

export const viewPropsSchema = z.object({
  object: objectKeySchema,
  name: z.string().min(1).max(120),
  kind: z.enum(['table', 'kanban', 'calendar', 'timeline', 'form']),
  elements: z.array(viewElementSchema),
  groupBy: identSchema.optional(),
  dateField: identSchema.optional(),
  sort: z.array(z.object({ field: identSchema, direction: z.enum(['asc', 'desc']) })).optional(),
  filter: z
    .array(z.object({ field: identSchema, op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'in', 'isNull']), value: z.unknown() }))
    .optional(),
  hidden: z.boolean().optional(),
});
export type ViewProps = z.infer<typeof viewPropsSchema>;

/** A ZEN decision model (JDM graph) attached to an object as a validation or calculation. */
export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

export const rulePropsSchema = z.object({
  object: objectKeySchema,
  name: z.string().min(1).max(120),
  /**
   * validation: returns an error message or null. calculation: returns field values.
   * routing: picks a path (approvals). parameters: returns the parameters a module passes to
   * kernel building blocks (rates, bands, rounding, order).
   */
  kind: z.enum(['validation', 'calculation', 'routing', 'parameters']),
  /** When the rule runs. compute: when a module calculation asks for it. */
  on: z.enum(['save', 'transition', 'manual', 'compute']),
  /** Rules that play the same role share a group (e.g. "payroll.statutory", "payroll.items"). */
  group: z.string().regex(/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)*$/).max(80).optional(),
  /** Inclusive validity window. A calculation for a date uses the rules in force on that date. */
  effectiveFrom: isoDateSchema.optional(),
  effectiveTo: isoDateSchema.optional(),
  /** ZEN JSON Decision Model. Validated structurally by @ew/runtime/rules. */
  decision: z.record(z.string(), z.unknown()),
  /** validation: output field holding an error message (empty/null = valid). calculation: output -> field mapping. */
  outputs: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
});
export type RuleProps = z.infer<typeof rulePropsSchema>;

/** XState-compatible statechart, stored as data. */
export const flowPropsSchema = z.object({
  object: objectKeySchema,
  name: z.string().min(1).max(120),
  initial: z.string().min(1),
  states: z.record(
    z.string(),
    z.object({
      label: z.string().optional(),
      type: z.enum(['final']).optional(),
      on: z
        .record(
          z.string(),
          z.object({
            target: z.string(),
            /** Rule component id that must pass (ZEN) for the transition. */
            guard: z.string().optional(),
            /** Permission relation required on the record (OpenFGA), default "editor". */
            permission: z.string().optional(),
            label: z.string().optional(),
          }),
        )
        .optional(),
    }),
  ),
});
export type FlowProps = z.infer<typeof flowPropsSchema>;

export const workflowStepSchema: z.ZodType<WorkflowStep> = z.lazy(() =>
  z.object({
    id: z.string().min(1).max(80),
    type: z.enum(['recordCreate', 'recordUpdate', 'recordFind', 'sendEmail', 'sendMessage', 'httpRequest', 'code', 'branch', 'iterator', 'aiAgent', 'delay', 'form', 'approval', 'command']),
    name: z.string().max(120).optional(),
    config: z.record(z.string(), z.unknown()),
    /** branch: condition expression (ZEN expression) -> step ids. */
    branches: z.array(z.object({ when: z.string(), steps: z.array(workflowStepSchema) })).optional(),
    steps: z.array(workflowStepSchema).optional(),
  }),
);
export interface WorkflowStep {
  id: string;
  type:
    | 'recordCreate'
    | 'recordUpdate'
    | 'recordFind'
    | 'sendEmail'
    | 'sendMessage'
    | 'httpRequest'
    | 'code'
    | 'branch'
    | 'iterator'
    | 'aiAgent'
    | 'delay'
    | 'form'
    | 'approval'
    | 'command';
  name?: string | undefined;
  config: Record<string, unknown>;
  branches?: { when: string; steps: WorkflowStep[] }[] | undefined;
  steps?: WorkflowStep[] | undefined;
}

export const workflowTriggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('recordEvent'), object: objectKeySchema, event: z.enum(['created', 'updated', 'deleted', 'transitioned']) }),
  z.object({ type: z.literal('manual'), object: objectKeySchema.optional() }),
  z.object({ type: z.literal('schedule'), cron: z.string().min(9).max(120) }),
  z.object({ type: z.literal('webhook'), path: z.string().regex(/^[a-z0-9-]{3,60}$/) }),
  z.object({ type: z.literal('moduleEvent'), event: z.string().min(3).max(120) }),
]);
export type WorkflowTrigger = z.infer<typeof workflowTriggerSchema>;

export const workflowPropsSchema = z.object({
  name: z.string().min(1).max(120),
  trigger: workflowTriggerSchema,
  steps: z.array(workflowStepSchema),
  enabled: z.boolean().optional(),
});
export type WorkflowProps = z.infer<typeof workflowPropsSchema>;

export const COMPONENT_TYPES = ['object', 'field', 'view', 'rule', 'flow', 'workflow'] as const;
export const componentTypeSchema = z.enum(COMPONENT_TYPES);
export type ComponentType = z.infer<typeof componentTypeSchema>;

export const PROPS_SCHEMA_BY_TYPE = {
  object: objectPropsSchema,
  field: fieldPropsSchema,
  view: viewPropsSchema,
  rule: rulePropsSchema,
  flow: flowPropsSchema,
  workflow: workflowPropsSchema,
} as const;

export interface PropsByType {
  object: ObjectProps;
  field: FieldProps;
  view: ViewProps;
  rule: RuleProps;
  flow: FlowProps;
  workflow: WorkflowProps;
}

/** Component id conventions: "object:ledger.journalEntry", "field:ledger.journalEntry.memo", "view:...". */
export const componentIdSchema = z.string().regex(/^(object|field|view|rule|flow|workflow):[a-zA-Z0-9._-]{3,160}$/);

/** A full definition, contributed by the layer that introduces the component. */
export const componentDefinitionSchema = z.object({
  op: z.literal('define'),
  id: componentIdSchema,
  type: componentTypeSchema,
  props: z.record(z.string(), z.unknown()),
  /** Ownership per property; unlisted properties are customizable. */
  ownership: z.record(z.string(), ownershipSchema).optional(),
});

/** A patch from a higher layer. Element arrays (view.elements) merge by element id. */
export const componentPatchSchema = z.object({
  op: z.literal('patch'),
  id: componentIdSchema,
  props: z.record(z.string(), z.unknown()).optional(),
  /** Element-wise merge for `elements`: upsert by id. */
  elements: z.array(z.record(z.string(), z.unknown())).optional(),
  /** Element ids to remove from the merged result. */
  removeElements: z.array(z.string()).optional(),
});

export const layerEntrySchema = z.discriminatedUnion('op', [componentDefinitionSchema, componentPatchSchema]);
export type ComponentDefinition = z.infer<typeof componentDefinitionSchema>;
export type ComponentPatch = z.infer<typeof componentPatchSchema>;
export type LayerEntry = z.infer<typeof layerEntrySchema>;

export const LAYER_KINDS = ['platform', 'module', 'tenant'] as const;
export type LayerKind = (typeof LAYER_KINDS)[number];

export const layerSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(LAYER_KINDS),
  /** Module key for module layers. */
  module: z.string().optional(),
  version: z.string().optional(),
  entries: z.array(layerEntrySchema),
});
export type Layer = z.infer<typeof layerSchema>;

export function objectComponentId(objectKey: string): string {
  return `object:${objectKey}`;
}
export function fieldComponentId(objectKey: string, fieldKey: string): string {
  return `field:${objectKey}.${fieldKey}`;
}
export function namespaceOf(objectKey: string): string {
  const ns = objectKey.split('.')[0];
  if (ns === undefined || ns === '') throw new Error(`Invalid object key ${objectKey}`);
  return ns;
}
