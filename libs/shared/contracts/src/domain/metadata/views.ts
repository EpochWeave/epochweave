/** Saved views of an object. */
import { z } from 'zod';
import { identSchema, objectKeySchema } from './names';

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
  /** Table: group rows by this select or status field. Kanban: the field whose options are the columns. */
  groupBy: identSchema.optional(),
  dateField: identSchema.optional(),
  /** Kanban: cards show the record name only. */
  compact: z.boolean().optional(),
  sort: z.array(z.object({ field: identSchema, direction: z.enum(['asc', 'desc']) })).optional(),
  filter: z
    .array(
      z.object({
        field: identSchema,
        op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'in', 'notIn', 'isNull']),
        value: z.unknown(),
      }),
    )
    .optional(),
  hidden: z.boolean().optional(),
});
export type ViewProps = z.infer<typeof viewPropsSchema>;
