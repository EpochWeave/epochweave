/** Printed documents. */
import { z } from 'zod';
import { identSchema, objectKeySchema } from './names';

const printedFieldSchema = z.object({ field: identSchema, label: z.string().min(1).max(60).optional() }).strict();

/** A field, or one of a linked record: "due", "customer.phone", "booking.customer.phone". */
const linkedFieldSchema = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{0,39}(\.[a-z][a-zA-Z0-9]{0,39}){0,2}$/, 'a field, or a field of a linked record');

/** Records that belong to this one, as a table in the order they were entered. */
const printedTableSchema = z
  .object({
    object: objectKeySchema,
    /** Its field that links to the printed record. */
    via: identSchema,
    columns: z.array(printedFieldSchema).min(1).max(8),
    /** Above the table, where a document has several; the records' own name unless set. */
    heading: z.string().trim().min(1).max(60).optional(),
  })
  .strict();
export type PrintedTableProps = z.infer<typeof printedTableSchema>;

/** One printed document of an object, such as a quote (ADR 0047). It says what is printed, not where. */
export const documentPropsSchema = z
  .object({
    /** Its name in menus and in the file's name. */
    name: z.string().trim().min(1).max(60),
    object: objectKeySchema,
    /** Printed at the top instead of the name. */
    heading: z.string().trim().min(1).max(60).optional(),
    /** Stages of the record it is offered in; every stage unless set. */
    stages: z.array(identSchema).min(1).max(20).optional(),
    /** Who it is for: a linked record, by its name, and these fields of it. */
    party: z
      .object({ field: linkedFieldSchema, label: z.string().min(1).max(60).optional(), fields: z.array(identSchema).max(6).optional() })
      .strict()
      .optional(),
    fields: z
      .array(printedFieldSchema.extend({ field: linkedFieldSchema }))
      .max(20)
      .optional(),
    lines: printedTableSchema.optional(),
    /** Tables under the first, such as the parts under the labour, or the payments. One without rows is left out. */
    moreLines: z.array(printedTableSchema).max(4).optional(),
    /** Amounts of the record itself; the last one stands out. */
    totals: z.array(printedFieldSchema).max(10).optional(),
    /** Fixed text, or a text field of the record. */
    notes: z
      .array(
        z
          .object({
            label: z.string().min(1).max(60).optional(),
            text: z.string().trim().min(1).max(2000).optional(),
            field: identSchema.optional(),
          })
          .strict()
          .refine((n) => (n.text === undefined) !== (n.field === undefined), 'a note has either text or a field'),
      )
      .max(5)
      .optional(),
    /** Lines to sign on, such as "Received by". */
    signatures: z.array(z.string().trim().min(1).max(60)).max(3).optional(),
    footer: z.string().trim().min(1).max(300).optional(),
  })
  .strict();
export type DocumentProps = z.infer<typeof documentPropsSchema>;

/** Every table of a document, in the order they are printed. */
export const tablesOf = (d: Pick<DocumentProps, 'lines' | 'moreLines'>): PrintedTableProps[] => [
  ...(d.lines ? [d.lines] : []),
  ...(d.moreLines ?? []),
];
