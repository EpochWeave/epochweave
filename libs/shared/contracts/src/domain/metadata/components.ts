/** Components of every type, their patches, and the layers that hold them. */
import { z } from 'zod';
import { settingsPropsSchema } from '../settings';
import { documentPropsSchema } from './documents';
import { flowPropsSchema } from './flows';
import { layoutPropsSchema, navigationPropsSchema, screenPropsSchema } from './layouts';
import { modelPropsSchema } from './models';
import { ownershipSchema, fieldPropsSchema, objectPropsSchema } from './objects';
import { reportPropsSchema } from './reports';
import { samplePropsSchema } from './samples';
import { viewPropsSchema } from './views';
import { workflowPropsSchema } from './workflows';

export const COMPONENT_TYPES = [
  'object',
  'field',
  'view',
  'model',
  'flow',
  'workflow',
  'layout',
  'navigation',
  'screen',
  'report',
  'settings',
  'sample',
  'document',
] as const;

export const componentTypeSchema = z.enum(COMPONENT_TYPES);
export type ComponentType = z.infer<typeof componentTypeSchema>;

export const PROPS_SCHEMA_BY_TYPE = {
  object: objectPropsSchema,
  field: fieldPropsSchema,
  view: viewPropsSchema,
  model: modelPropsSchema,
  flow: flowPropsSchema,
  workflow: workflowPropsSchema,
  layout: layoutPropsSchema,
  navigation: navigationPropsSchema,
  screen: screenPropsSchema,
  report: reportPropsSchema,
  settings: settingsPropsSchema,
  sample: samplePropsSchema,
  document: documentPropsSchema,
} as const;

/** Component id conventions: "object:ledger.journalEntry", "field:ledger.journalEntry.memo", "view:...". */
export const componentIdSchema = z
  .string()
  .regex(/^(object|field|view|model|flow|workflow|layout|navigation|screen|report|settings|sample|document):[a-zA-Z0-9._-]{3,160}$/);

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

export const layerSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(LAYER_KINDS),
  module: z.string().optional(),
  version: z.string().optional(),
  entries: z.array(layerEntrySchema),
});
export type Layer = z.infer<typeof layerSchema>;
