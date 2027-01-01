/** Objects and their fields. */
import { z } from 'zod';
import { settingNameSchema } from '../settings';
import { ICON_NAMES } from '../icons';
import { identSchema, objectKeySchema } from './names';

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
  /** Someone of the workspace, by their account. */
  'person',
  'status',
  'json',
  'file',
  'image',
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

/** A gap-free number for a text field (ADR 0021). */
export const sequenceSchema = z.object({
  pattern: z
    .string()
    .min(3)
    .max(80)
    .refine((p) => (p.match(/\{#{1,10}\}/g) ?? []).length === 1, 'The pattern needs exactly one number, written {#} to {##########}'),
  on: z.string().regex(/^(create|[a-zA-Z][a-zA-Z0-9_]{0,59})$/),
  date: identSchema.optional(),
  /** A pattern setting that replaces `pattern` when the workspace sets it ("accounting.invoiceNumbering"). */
  patternSetting: settingNameSchema.optional(),
});
export type SequenceSpec = z.infer<typeof sequenceSchema>;

export const fieldPropsSchema = z.object({
  object: objectKeySchema,
  key: identSchema,
  type: fieldTypeSchema,
  label: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
  /** What a new record starts with. In a date, "today" is the day it is made. */
  defaultValue: z.unknown().optional(),
  options: z.array(selectOptionSchema).optional(),
  /** relation target object key (many-to-one). */
  target: objectKeySchema.optional(),
  /** money: fixed currency, or omitted for per-record currency. */
  currency: z.string().length(3).optional(),
  /**
   * money: keep the amount in the workspace's base currency too (ADR 0026). The platform adds
   * `<key>Rate` (editable) and `<key>Base` (calculated) and fills them at the rate of `date`
   * (a date or date-time field of the object), or of the day the record was created.
   */
  convert: z.object({ date: identSchema.optional() }).strict().optional(),
  /** decimal: digits after the point. */
  scale: z.number().int().min(0).max(12).optional(),
  maxLength: z.number().int().min(1).max(100_000).optional(),
  /** file and image: how many the field takes (10 unless set). */
  maxFiles: z.number().int().min(1).max(20).optional(),
  /** integer: a number that names something, such as a year, shown as its digits: 2026 and not 2,026. */
  plain: z.boolean().optional(),
  hidden: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  /**
   * date and datetime: how many days before to remind the people named on the record, or its maker when it
   * names nobody. 0 is on the day.
   */
  remind: z.number().int().min(0).max(365).optional(),
  /** relation: the record is part of its target (lines of an invoice, messages of a ticket). */
  parent: z.boolean().optional(),
  /**
   * relation marked parent: false keeps the record open when its parent is locked. It still counts
   * in the parent's totals (an allocation of a payment to an issued invoice). Default true.
   */
  lockWithParent: z.boolean().optional(),
  /** Stays editable while the record is in a locked state (a note on a posted entry). */
  editableWhenLocked: z.boolean().optional(),
  /**
   * text: a gap-free number given by the platform (ADR 0021). `pattern` has tokens {YYYY}, {YY}, {MM}
   * (from `date`, or today), {<field>} and one number run {#} to {##########}; `on` is "create" or a
   * state of a flow on the object, entered for the first time.
   */
  sequence: sequenceSchema.optional(),
  /**
   * Left empty on save, the value is copied from the record a link points to ("item.price"), and copied
   * again when the link changes; from then on it is the record's own value (ADR 0050).
   */
  fillFrom: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]{0,62}\.[a-z][a-zA-Z0-9]{0,62}$/)
    .optional(),
});
export type FieldProps = z.infer<typeof fieldPropsSchema>;

/** What a new record starts with in a field, on a day in the workspace's time zone. */
export function startingValue(field: Pick<FieldProps, 'type' | 'defaultValue'>, today: string): unknown {
  const { type, defaultValue } = field;
  if (type === 'date' && defaultValue === 'today') return today;
  // Decimals are kept as text, so that they stay exact.
  return type === 'decimal' && typeof defaultValue === 'number' ? String(defaultValue) : defaultValue;
}

/** What a new record starts with in the fields nobody said anything about. A field left empty on purpose stays empty. */
export function startingValues(
  fields: readonly FieldProps[],
  values: Readonly<Record<string, unknown>>,
  today: string,
): Record<string, unknown> {
  return Object.fromEntries(
    fields.flatMap((f) =>
      f.defaultValue !== undefined && f.type !== 'status' && f.sequence === undefined && values[f.key] === undefined
        ? [[f.key, startingValue(f, today)]]
        : [],
    ),
  );
}

/** A field of the record, or of the record it is linked to ("startsOn", "booking.startsOn"). */
const ownOrLinkedFieldSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/);

/**
 * Records of the object take some of what a linked record has, over a period (ADR 0049): two chairs of
 * two hundred, the one meeting room. The platform refuses a save that would take more than there is at
 * any moment. Fields one link away all go through the same link.
 */
export const capacitySchema = z
  .object({
    /** The link to what is taken. */
    resource: identSchema,
    /** How much of it: a number field. One when left out. */
    quantity: identSchema.optional(),
    /** The period: two dates (the last day included) or two date-times. */
    from: ownOrLinkedFieldSchema,
    to: ownOrLinkedFieldSchema,
    /** How much there is: a number field of the linked record. One of each when left out: a room, a stylist. */
    limit: identSchema.optional(),
    /** The record counts while this status is one of these; always when left out. */
    while: z.object({ field: ownOrLinkedFieldSchema, in: z.array(z.string().min(1).max(60)).min(1).max(20) }).optional(),
    /** Of those, the ones in which it still counts after its period has ended: it is not back yet. */
    openWhile: z.array(z.string().min(1).max(60)).min(1).max(20).optional(),
  })
  .strict();
export type Capacity = z.infer<typeof capacitySchema>;

export const objectPropsSchema = z.object({
  key: objectKeySchema,
  labelSingular: z.string().min(1).max(120),
  labelPlural: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  icon: z
    .string()
    .max(40)
    .optional()
    .describe(`One of: ${ICON_NAMES.join(', ')}. Left out, one is chosen by the name`),
  titleField: identSchema.optional(),
  hidden: z.boolean().optional(),
  /** In the sidebar without anyone putting it there. Left out: yes, unless its records are parts of another object's. */
  listed: z.boolean().optional(),
  /** Where it stands in a sidebar that nobody arranged: the group it is in, and its place there, lowest first. */
  sidebar: z.object({ group: z.string().min(1).max(40).optional(), position: z.number().int().min(0).max(999).optional() }).optional(),
  /** true for typed tables owned by an official module's SQL migrations (no generated DDL). */
  managedStorage: z.boolean().optional(),
  /** Records of this object are people or companies: they show a picture (or initials). */
  picture: z.object({ kind: z.enum(['person', 'company']), field: identSchema.optional() }).optional(),
  capacity: capacitySchema.optional(),
  /** The layout of its record pages (a layout component id). Without one, a page is generated. */
  layout: z
    .string()
    .regex(/^layout:[a-zA-Z0-9._-]{3,160}$/)
    .optional(),
});
export type ObjectProps = z.infer<typeof objectPropsSchema>;

/**
 * The engine type that holds a field's value (record values use the engine's JSON conventions).
 * json, file and image fields have none: formulas cannot read them.
 */
export const FIELD_ENGINE_TYPE: Readonly<Record<FieldType, unknown>> = {
  text: 'text',
  longText: 'text',
  email: 'text',
  phone: 'text',
  url: 'text',
  select: 'text',
  status: 'text',
  relation: 'text',
  person: 'text',
  datetime: 'text',
  integer: 'number',
  decimal: 'number',
  money: 'money',
  boolean: 'bool',
  date: 'date',
  multiSelect: { list: 'text' },
  json: undefined,
  file: undefined,
  image: undefined,
};

/** Stands for whoever asks, in a filter on a person: a view of "my jobs" is one view for everybody. */
export const ME = '@me';

/** The people a record is assigned to: those its person fields name. */
export function assignedTo(fields: readonly Pick<FieldProps, 'key' | 'type'>[], values: Readonly<Record<string, unknown>>): string[] {
  return fields.flatMap((f) => {
    const id = f.type === 'person' ? values[f.key] : undefined;
    return typeof id === 'string' ? [id] : [];
  });
}
