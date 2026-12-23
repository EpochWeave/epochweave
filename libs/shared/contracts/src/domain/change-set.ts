import { z } from 'zod';
import { componentIdSchema, layerEntrySchema } from './metadata';

/** Who did something. Agents always act on behalf of a user and never with more permissions. */
/** A change made by a workflow run on someone's behalf; depth stops workflows triggering each other forever. */
export const viaSchema = z.object({ workflow: z.string().max(200), run: z.uuid(), depth: z.number().int().min(1).max(100) });
export const actorSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('user'), id: z.uuid(), via: viaSchema.optional() }),
  z.object({ type: z.literal('agent'), id: z.string().min(1).max(80), onBehalfOf: z.uuid(), via: viaSchema.optional() }),
  z.object({ type: z.literal('system'), id: z.string().min(1).max(80) }),
  z.object({ type: z.literal('module'), id: z.string().min(1).max(80) }),
]);
export type Actor = z.infer<typeof actorSchema>;

export const moduleKeySchema = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);
export const semverSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

export const changeOpSchema = z.discriminatedUnion('op', [
  /** Add or replace an entry in the tenant layer (a definition of a tenant component, or a patch of a lower one). */
  z.object({ op: z.literal('upsertEntry'), entry: layerEntrySchema }),
  /** Remove the tenant layer's entry for a component: deletes a tenant component or reverts a customization. */
  z.object({ op: z.literal('removeEntry'), id: componentIdSchema }),
  z.object({ op: z.literal('installModule'), module: moduleKeySchema, version: semverSchema }),
  z.object({
    op: z.literal('upgradeModule'),
    module: moduleKeySchema,
    version: semverSchema,
    /** Conflict resolutions keyed "componentId#prop": keep the tenant value or take the module's. */
    resolutions: z.record(z.string(), z.enum(['keepTenant', 'takeModule'])).optional(),
  }),
  z.object({ op: z.literal('uninstallModule'), module: moduleKeySchema }),
]);
export type ChangeOp = z.infer<typeof changeOpSchema>;

export const changeSourceSchema = z.enum(['user', 'ai', 'module', 'builder']);

export const changeSetInputSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(4000).optional(),
  source: changeSourceSchema,
  ops: z.array(changeOpSchema).min(1).max(500),
  /** Explicit approval to run changes flagged destructive (data loss). */
  approveDestructive: z.boolean().optional(),
});
export type ChangeSetInput = z.infer<typeof changeSetInputSchema>;

export const CHANGE_SET_STATUSES = ['draft', 'checked', 'failed', 'applied', 'rolledBack', 'discarded'] as const;
export type ChangeSetStatus = (typeof CHANGE_SET_STATUSES)[number];

/** Versioned event envelope written to the outbox. Event schemas are versioned; never change a version's meaning. */
export const eventEnvelopeSchema = z.object({
  id: z.uuid(),
  type: z.string().regex(/^[a-z][a-zA-Z0-9-]*(\.[a-zA-Z0-9]+)+$/),
  version: z.number().int().min(1),
  tenantId: z.uuid(),
  occurredAt: z.iso.datetime(),
  actor: actorSchema,
  payload: z.record(z.string(), z.unknown()),
});
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
