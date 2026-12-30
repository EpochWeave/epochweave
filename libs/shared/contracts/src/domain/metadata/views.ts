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

const viewCondition = z.object({
  field: identSchema,
  op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'in', 'notIn', 'isNull']),
  value: z.unknown(),
});

export const viewPropsSchema = z.object({
  object: objectKeySchema,
  name: z.string().min(1).max(120),
  kind: z.enum(['table', 'kanban', 'calendar', 'timeline', 'form']),
  elements: z.array(viewElementSchema),
  /**
   * Table: group rows by this select or status field. Kanban: the field whose options are the columns.
   * Calendar: the field whose options mark the records.
   */
  groupBy: identSchema.optional(),
  /** Calendar: the date or date-time that puts a record on a day. */
  dateField: identSchema.optional(),
  /** Calendar: the date or date-time of its last day, for records that take several. */
  endField: identSchema.optional(),
  /** Kanban: cards show the record name only. */
  compact: z.boolean().optional(),
  sort: z.array(z.object({ field: identSchema, direction: z.enum(['asc', 'desc']) })).optional(),
  /** All of them must hold; one with `or` holds when it or any of those does. */
  filter: z.array(viewCondition.extend({ or: z.array(viewCondition).min(1).max(5).optional() })).optional(),
  hidden: z.boolean().optional(),
});
export type ViewProps = z.infer<typeof viewPropsSchema>;
