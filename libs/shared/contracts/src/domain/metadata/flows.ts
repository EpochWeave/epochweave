/** Status flows. */
import { z } from 'zod';
import { identSchema, objectKeySchema } from './names';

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
      /**
       * Locked: the record and its lines cannot change or be deleted while here, except fields
       * marked editableWhenLocked; only transitions move it on (ADR 0021).
       */
      lock: z.boolean().optional(),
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
