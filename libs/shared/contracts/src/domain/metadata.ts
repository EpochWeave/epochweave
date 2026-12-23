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
    .array(
      z.object({ field: identSchema, op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'in', 'isNull']), value: z.unknown() }),
    )
    .optional(),
  hidden: z.boolean().optional(),
});
export type ViewProps = z.infer<typeof viewPropsSchema>;

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

/**
 * One element of a calculation model: input, value, parameter, table, function, check or example.
 * Elements merge layer by layer by `id`, so a module or tenant can change one value of a model
 * without restating the rest. The logic engine validates everything else (`model.check`).
 */
export const modelElementSchema = z.looseObject({
  id: z.string().regex(/^[a-zA-Z0-9._:-]{1,160}$/),
  kind: z.enum(['input', 'value', 'parameter', 'table', 'function', 'check', 'example']),
  name: z.string().min(1).max(200),
});
export type ModelElementProps = z.infer<typeof modelElementSchema>;

/**
 * A calculation model: business logic as data, evaluated by the logic engine. Modules ship models,
 * rule packs and tenants patch their elements, the AI edits them through the same change pipeline.
 */
export const modelPropsSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(4000).optional(),
  /** The object the model calculates for, when it belongs to one. */
  object: objectKeySchema.optional(),
  /**
   * calculation: produces values. validation: its checks must hold (on save or transition).
   * routing: produces the path to take (approvals, assignment).
   */
  purpose: z.enum(['calculation', 'validation', 'routing']).default('calculation'),
  /** When the platform runs it. compute: when a module asks for it. */
  on: z.enum(['save', 'transition', 'manual', 'compute']).default('compute'),
  /** Models that play the same role share a group (e.g. "payroll.payslip"). */
  group: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)*$/)
    .max(80)
    .optional(),
  /** Inclusive validity window of this version of the model. */
  effectiveFrom: isoDateSchema.optional(),
  effectiveTo: isoDateSchema.optional(),
  /** Names returned when the model is evaluated; defaults to every value. */
  outputs: z.array(z.string().min(1).max(64)).optional(),
  elements: z.array(modelElementSchema).max(2000),
  enabled: z.boolean().optional(),
});
export type ModelProps = z.infer<typeof modelPropsSchema>;

const flowKeySchema = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/, 'Use letters, digits and _ (start with a letter)');

/**
 * A status flow: the states a record moves through and the transitions between them, as data.
 * The shape is a subset of an XState machine config (initial, states, on, target, guard), so XState
 * tooling can read and draw it; the platform runs it itself (see @ew/runtime/flows).
 * The record's state lives in `field`, a field of type "status" on `object`. People and agents
 * change it only through transitions.
 */
export const flowPropsSchema = z.object({
  object: objectKeySchema,
  /** The status field holding the state (default "status"). */
  field: identSchema.default('status'),
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  initial: flowKeySchema,
  states: z.record(
    flowKeySchema,
    z.object({
      label: z.string().max(120).optional(),
      color: z.string().max(20).optional(),
      /** A final state has no way out. */
      type: z.enum(['final']).optional(),
      on: z
        .record(
          flowKeySchema,
          z.object({
            target: flowKeySchema,
            label: z.string().max(120).optional(),
            /** Validation model (component id) whose checks must hold on the record for this transition. */
            guard: z.string().optional(),
            /**
             * Workspace roles allowed to make this transition, besides needing edit rights on the
             * record. Omitted: anyone who may edit the record.
             */
            roles: z
              .array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/))
              .max(50)
              .optional(),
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
    type: z.enum([
      'recordCreate',
      'recordUpdate',
      'recordFind',
      'sendEmail',
      'sendMessage',
      'httpRequest',
      'code',
      'branch',
      'iterator',
      'aiAgent',
      'delay',
      'form',
      'approval',
      'command',
    ]),
    name: z.string().max(120).optional(),
    config: z.record(z.string(), z.unknown()),
    /** branch: condition formula (logic engine) -> step ids. */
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

export const COMPONENT_TYPES = ['object', 'field', 'view', 'model', 'flow', 'workflow'] as const;
export const componentTypeSchema = z.enum(COMPONENT_TYPES);
export type ComponentType = z.infer<typeof componentTypeSchema>;

export const PROPS_SCHEMA_BY_TYPE = {
  object: objectPropsSchema,
  field: fieldPropsSchema,
  view: viewPropsSchema,
  model: modelPropsSchema,
  flow: flowPropsSchema,
  workflow: workflowPropsSchema,
} as const;

export interface PropsByType {
  object: ObjectProps;
  field: FieldProps;
  view: ViewProps;
  model: ModelProps;
  flow: FlowProps;
  workflow: WorkflowProps;
}

/** Component id conventions: "object:ledger.journalEntry", "field:ledger.journalEntry.memo", "view:...". */
export const componentIdSchema = z.string().regex(/^(object|field|view|model|flow|workflow):[a-zA-Z0-9._-]{3,160}$/);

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
