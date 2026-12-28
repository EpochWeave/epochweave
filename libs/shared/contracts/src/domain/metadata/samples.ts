/** Sample data. */
import { z } from 'zod';
import { identSchema, objectKeySchema } from './names';

/** A file of the module that ships the sample, as the value of a file or image field. */
export const sampleFileSchema = z
  .object({ $file: z.string().regex(/^[a-z0-9][a-z0-9/_-]{0,150}\.[a-z0-9]{1,8}$/, 'A path in the module, such as samples/tent.jpg') })
  .strict();

/** A value of a sample record that points at another one: `{ "$ref": "amina" }`. */
export const sampleRefSchema = z.object({ $ref: z.string().min(1).max(80) }).strict();

/** A day relative to the day the sample is loaded, with a time of day for a date-time field. */
export const sampleDaySchema = z
  .object({
    $day: z.number().int().min(-3650).max(3650),
    $time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM')
      .optional(),
  })
  .strict();

/** One step of a sample: a record to create, or a later change to one created before it. */
export const sampleElementSchema = z
  .object({
    id: z.string().min(1).max(80),
    position: z.number().optional(),
    object: objectKeySchema.optional(),
    /** The id of the earlier element whose record this step changes. */
    change: z.string().min(1).max(80).optional(),
    /** What someone would type; relations and dates may use `$ref` and `$day`. */
    values: z.record(identSchema, z.unknown()).default({}),
    /** Status changes made after the values, in order. */
    events: z.array(z.string().min(1).max(60)).max(20).default([]),
  })
  .refine((e) => (e.object === undefined) !== (e.change === undefined), 'Name the object of a new record, or the element to change');
export type SampleElement = z.infer<typeof sampleElementSchema>;

/** Sample records for demos (ADR 0045), as a script run from top to bottom. */
export const samplePropsSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  elements: z.array(sampleElementSchema).max(500),
});
export type SampleProps = z.infer<typeof samplePropsSchema>;

/** A sample's steps in the order they run: by position, then as written. */
export function sampleSteps(elements: readonly SampleElement[]): SampleElement[] {
  return elements
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.position ?? a.i) - (b.e.position ?? b.i) || a.i - b.i)
    .map((x) => x.e);
}
