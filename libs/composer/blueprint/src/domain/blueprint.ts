import { ICON_NAMES } from '@ew/shared/contracts';
import { z } from 'zod';

/** Field types a blueprint may use. Status fields come from status flows, not from this list. */
export const BLUEPRINT_FIELD_TYPES = [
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
  'person',
  'image',
  'file',
] as const;

const name = z.string().trim().min(1).max(80);

/** Text in a workflow or a document may be long; names stay short. */
const words = (max: number) => z.string().trim().min(1).max(max);

/** How a field is worked out from others, on every save. */
export const blueprintCalculationSchema = z.object({
  formula: words(1000).describe(
    'Fields and sums by name in square brackets: "[Quantity] * [Unit price]", "[Lines] - [Paid]", "[Pieces] * [Hire.Days]" of the record it is part of',
  ),
  sums: z
    .array(
      z.object({
        name: name.describe('What the formula calls it'),
        of: name.describe('The object whose records are added up; they link to this one'),
        field: name.optional().describe('The number or money field added up; leave out to count the records'),
        only: z
          .object({ field: name, values: z.array(name).min(1).max(20) })
          .optional()
          .describe('Only records whose choice or stage is one of these'),
      }),
    )
    .max(10)
    .optional(),
  emptyIsZero: z.boolean().optional().describe('An empty number counts as 0 (a discount, a deposit); otherwise the result stays empty'),
});
export type BlueprintCalculation = z.infer<typeof blueprintCalculationSchema>;

export const blueprintFieldSchema = z.object({
  name: name.describe('Label people see, such as "Monthly rent"'),
  type: z.enum(BLUEPRINT_FIELD_TYPES),
  required: z.boolean().optional(),
  description: z.string().max(500).optional(),
  options: z.array(name).max(40).optional().describe('Choices, for select and multiSelect'),
  linksTo: name.optional().describe('For relation: the name of the object it points to'),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional()
    .describe('For money with one fixed currency, an ISO code such as KES'),
  partOf: z.boolean().optional().describe('For relation: this record is a line or part of that one, such as an order line of its order'),
  unique: z.boolean().optional().describe('No two records may have the same, such as a number plate'),
  startsWith: z
    .union([z.string().max(200), z.number(), z.boolean()])
    .optional()
    .describe('What a new record starts with; "today" for a date'),
  numbered: z
    .object({
      pattern: words(60).describe('One run of # in braces for the number, and {YYYY}, {YY} or {MM}: "INV-{YYYY}-{####}"'),
      when: name.optional().describe('The stage in which it gets its number; leave out for when it is made'),
    })
    .optional()
    .describe('For text: the system numbers the records, without gaps; people never type it'),
  remindDaysBefore: z.number().int().min(0).max(365).optional().describe('For a date: tell the person the record is assigned to'),
  opensWhenLocked: z
    .boolean()
    .optional()
    .describe(
      'Can still be changed in a locked stage; on a partOf link: such parts can still be added, such as payments of an issued invoice',
    ),
  copiedFrom: name.optional().describe('"Link.Field": filled from the linked record when left empty, such as "Item.Price"'),
  calculated: blueprintCalculationSchema.optional().describe('The system works this field out; people do not fill it in'),
});
export type BlueprintField = z.infer<typeof blueprintFieldSchema>;

export const blueprintFlowSchema = z.object({
  name: name.describe('Such as "Lease stages"'),
  start: name.describe('The state new records start in'),
  states: z
    .array(
      z.object({
        name,
        final: z.boolean().optional(),
        locked: z.boolean().optional().describe('The record and its parts can no longer be changed, such as an issued invoice'),
      }),
    )
    .min(2)
    .max(20),
  moves: z
    .array(
      z.object({
        name: name.describe('An action, such as "Mark as signed"'),
        from: name,
        to: name,
        roles: z.array(name).min(1).max(10).optional().describe('Only people with one of these roles may make it'),
      }),
    )
    .min(1)
    .max(40),
});

/** How a condition tests a field: filled in or empty, or compared with a value or another field. */
export const CONDITION_TESTS = ['filled', 'empty', 'equal', 'notEqual', 'greater', 'greaterOrEqual', 'less', 'lessOrEqual'] as const;

/** A filter on other records: one of their fields compared with a value, a field of this record, or this record. */
export const blueprintAggregateFilterSchema = z.object({
  field: name.describe('A field of the other records'),
  is: z.enum(['equal', 'notEqual', 'greater', 'greaterOrEqual', 'less', 'lessOrEqual', 'oneOf']),
  value: z
    .union([
      z.string().max(200),
      z.number(),
      z.boolean(),
      z
        .array(z.union([z.string().max(200), z.number()]))
        .min(1)
        .max(20),
    ])
    .optional()
    .describe('A value; for oneOf, a list such as ["Assigned", "Picked up"]'),
  thisField: name.optional().describe('Compare with this field of the record being checked'),
  thisRecord: z.boolean().optional().describe('The other records link to the record being checked'),
});

export const blueprintConditionSchema = z
  .object({
    field: name.optional().describe('A field of this object, or "Link.Field" of a record it links to'),
    count: z
      .object({ of: name.describe('The object whose records are counted'), where: z.array(blueprintAggregateFilterSchema).max(10) })
      .optional()
      .describe('How many other records match; instead of field'),
    sum: z
      .object({
        of: name,
        field: name.describe('The number or money field added up'),
        where: z.array(blueprintAggregateFilterSchema).max(10),
      })
      .optional()
      .describe('The sum of a field over other records that match; instead of field'),
    is: z.enum(CONDITION_TESTS),
    value: z
      .union([z.string().max(200), z.number(), z.boolean()])
      .optional()
      .describe('What to compare with: a number, "85000 KES", 2027-03-01, a choice, true or false'),
    otherField: name.optional().describe('Or compare with another field of the same record'),
  })
  .refine((c) => [c.field, c.count, c.sum].filter((x) => x !== undefined).length === 1, 'Give one of field, count or sum');
export type BlueprintCondition = z.infer<typeof blueprintConditionSchema>;

/**
 * A rule a record must keep: on every save, or before one move of its status flow. All its
 * conditions must hold; people see the message when they do not. Rules look at the record's own
 * fields, fields of records it links to, and counts or sums over other records.
 */
export const blueprintRuleSchema = z.object({
  name: name.describe('Such as "Paid before collection"'),
  move: name.optional().describe('The move of the status flow it guards; leave out for a rule checked on every save'),
  when: z
    .array(blueprintConditionSchema)
    .max(5)
    .optional()
    .describe('The rule applies only while these all hold ("when Payment is On credit"); leave out for always'),
  conditions: z.array(blueprintConditionSchema).min(1).max(10).describe('All must hold'),
  message: z.string().trim().min(1).max(300).describe('What people are told when the rule does not hold'),
});
export type BlueprintRule = z.infer<typeof blueprintRuleSchema>;

/** Records take some of what a linked record has, over a period: never more than there is at any moment. */
export const blueprintLimitSchema = z.object({
  what: name.describe('The link field to what is taken, such as "Room" or "Tool"'),
  outOf: name
    .optional()
    .describe(
      'The number field of that record with how much there is, such as "Pieces owned"; one of each when left out, such as a stylist',
    ),
  quantity: name.optional().describe('The number field of this record with how much it takes; one when left out'),
  from: name.describe('The first day or time: a field, or "Link.Field" of the record it is part of'),
  to: name.describe('The last day (included) or the end time'),
  stages: z.array(name).min(1).max(20).optional().describe('Counts only in these stages, of this record or the one it is part of'),
  untilBack: z.array(name).min(1).max(20).optional().describe('Of those stages, the ones in which it counts even after the last day'),
});
export type BlueprintLimit = z.infer<typeof blueprintLimitSchema>;

export const blueprintObjectSchema = z.object({
  name: name.describe('Singular, such as "Lease"'),
  plural: name.describe('Such as "Leases"'),
  description: z.string().max(500).optional(),
  icon: z.enum(ICON_NAMES).optional().describe('What people know it by at a glance; another one for each object'),
  listed: z
    .boolean()
    .optional()
    .describe('Only for a partOf record that people also look through by itself, such as payments: it is in the sidebar too'),
  sidebarGroup: z
    .string()
    .min(1)
    .max(40)
    .optional()
    .describe('The part of the work it belongs to, one or two words, such as "Stock". Only when more than six objects are in the sidebar'),
  fields: z.array(blueprintFieldSchema).min(1).max(60),
  statusFlow: blueprintFlowSchema.optional(),
  rules: z.array(blueprintRuleSchema).max(30).optional(),
  limited: blueprintLimitSchema
    .optional()
    .describe('For bookings and hires of things there are only so many of: the system refuses to promise more than there is'),
});
export type BlueprintObject = z.infer<typeof blueprintObjectSchema>;

const ref = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{0,39}$/)
  .describe('A short name for the record, such as lease1');
const value = z.union([z.string().max(500), z.number(), z.boolean(), z.array(z.string().max(120)).max(20)]);
const values = z
  .record(z.string(), value)
  .describe('Field name to value; a relation takes the short name of a record of this scenario; money is a number, or "85000 KES"');

const because = name.describe('The name of the rule that refuses it');

export const blueprintStepSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('create'), object: name, as: ref, values: values.optional() }),
  z.object({ do: z.literal('update'), record: ref, values }),
  z.object({ do: z.literal('move'), record: ref, move: name.describe('The name of a move of the status flow') }),
  z.object({ do: z.literal('check'), record: ref, field: name, equals: value.describe('For the status, the state name') }),
  z.object({ do: z.literal('cannotMove'), record: ref, move: name, because: because.optional() }),
  z.object({ do: z.literal('cannotUpdate'), record: ref, values, because: because.optional() }),
  z.object({ do: z.literal('cannotCreate'), object: name, as: ref, values: values.optional(), because: because.optional() }),
]);
export type BlueprintStep = z.infer<typeof blueprintStepSchema>;

export const blueprintScenarioSchema = z.object({
  name: z.string().trim().min(1).max(200),
  steps: z.array(blueprintStepSchema).min(1).max(40),
});

/** Which records: a field of theirs compared with a value, or with a day counted from today. */
export const blueprintFilterSchema = z.object({
  field: name.describe('A field of the records, "Status", or "Link.Field" and "Link.Status" of a record they link to'),
  is: z.enum(['equal', 'notEqual', 'greater', 'greaterOrEqual', 'less', 'lessOrEqual', 'oneOf']),
  value: z
    .union([
      z.string().max(200),
      z.number(),
      z.boolean(),
      z
        .array(z.union([z.string().max(200), z.number()]))
        .min(1)
        .max(20),
    ])
    .optional(),
  daysFromToday: z
    .number()
    .int()
    .min(-3660)
    .max(3660)
    .optional()
    .describe('For a date, instead of value: 0 is today, 1 tomorrow, -30 a month ago'),
});
export type BlueprintFilter = z.infer<typeof blueprintFilterSchema>;

/** A printed page of one record, such as an invoice, a quote or a receipt. */
export const blueprintDocumentSchema = z.object({
  name: z.string().trim().min(1).max(60).describe('Such as "Invoice"'),
  of: name.describe('The object it prints a record of'),
  stages: z.array(name).max(20).optional().describe('Only offered in these stages'),
  to: name.optional().describe('The link field with who it is for'),
  toFields: z.array(name).max(6).optional().describe('Fields of that record under the name, such as Phone'),
  fields: z.array(name).max(20).optional().describe('Fields at the top, such as Date, or "Link.Field"'),
  tables: z
    .array(z.object({ of: name.describe('The object whose records link to this one'), columns: z.array(name).min(1).max(8) }))
    .max(5)
    .optional(),
  totals: z.array(name).max(10).optional().describe('Amounts of the record under the tables; the last stands out'),
  notes: z.array(words(1000)).max(5).optional().describe('Fixed text, such as how to pay'),
  signatures: z.array(z.string().trim().min(1).max(60)).max(3).optional().describe('Lines to sign on, such as "Received by"'),
});
export type BlueprintDocument = z.infer<typeof blueprintDocumentSchema>;

export const REPORT_SHOWS = ['number', 'bars', 'line', 'share', 'table', 'list'] as const;

export const blueprintReportPartSchema = z.object({
  title: z.string().trim().min(1).max(120),
  of: name.describe('The object whose records it is about'),
  show: z
    .enum(REPORT_SHOWS)
    .describe('number: one figure; bars, share and table: one per value of "by"; line: over time; list: the records themselves'),
  measures: z
    .array(
      z.object({
        is: z.enum(['count', 'sum', 'average']),
        field: name.optional().describe('For sum and average: a number or money field'),
      }),
    )
    .min(1)
    .max(4)
    .optional()
    .describe('Left out: how many records. Not for list'),
  by: name.optional().describe('The field that splits it, or "Link.Field"'),
  every: z.enum(['day', 'week', 'month', 'quarter', 'year']).optional().describe('When "by" is a date: one figure for each'),
  fields: z.array(name).min(1).max(8).optional().describe('For list: the columns'),
  date: name.optional().describe('The date field that puts a record in the period people choose; left out, every record counts'),
  where: z.array(blueprintFilterSchema).max(10).optional(),
});
export type BlueprintReportPart = z.infer<typeof blueprintReportPartSchema>;

export const blueprintReportSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe('One to three words, as on a tab: "Takings", "Hires out", "Best sellers". Never a sentence'),
  description: z.string().max(500).optional(),
  parts: z.array(blueprintReportPartSchema).min(1).max(12),
});
export type BlueprintReport = z.infer<typeof blueprintReportSchema>;

const templated = (max: number) => words(max).describe('Text; {Field} or {Link.Field} puts in a value of the record');
const setValues = z
  .record(z.string(), z.union([z.string().max(1000), z.number(), z.boolean()]))
  .describe('Field name to value: text with {Field}, a number, "500 KES", a choice, "today", or "{this record}" for a link to the record');

export const blueprintWorkflowStepSchema = z.discriminatedUnion('do', [
  z.object({
    do: z.literal('notify'),
    roles: z.array(name).max(10).optional().describe('Everyone with these roles'),
    person: name.optional().describe('Or the person field of the record that says who'),
    title: templated(200),
    text: templated(1000).optional(),
  }),
  z.object({ do: z.literal('create'), object: name, values: setValues }),
  z.object({ do: z.literal('update'), values: setValues.describe('Changes the record the workflow is about') }),
  z.object({ do: z.literal('move'), move: name.describe('A move of the record’s status flow') }),
  z.object({
    do: z.literal('wait'),
    hours: z.number().int().min(1).max(8784).optional(),
    until: name.optional().describe('Or until this date field of the record'),
  }),
  z.object({
    do: z.literal('approve'),
    roles: z.array(name).min(1).max(10).describe('Who may decide'),
    title: words(200).describe('What they decide; the steps after it run only when they approve'),
  }),
]);
export type BlueprintWorkflowStep = z.infer<typeof blueprintWorkflowStepSchema>;

/** Work that happens by itself when something happens, on a schedule, or from a button. */
export const blueprintWorkflowSchema = z.object({
  name: z.string().trim().min(1).max(120).describe('Such as "Tell the manager about big orders"'),
  when: z
    .object({
      event: z.enum(['created', 'changed', 'moved', 'button', 'schedule']),
      object: name.optional().describe('The object it is about. For schedule: once for each of its records that match "only"'),
      to: name.optional().describe('For moved: the stage records enter'),
      fields: z.array(name).max(10).optional().describe('For changed: only when one of these changes'),
      every: z.enum(['day', 'weekday', 'week', 'month']).optional().describe('For schedule; a week starts on Monday'),
      at: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional()
        .describe('For schedule: the time, such as 08:00'),
    })
    .describe('What starts it'),
  only: z.array(blueprintFilterSchema).max(10).optional().describe('Only for records of which all of these hold'),
  steps: z.array(blueprintWorkflowStepSchema).min(1).max(15),
});
export type BlueprintWorkflow = z.infer<typeof blueprintWorkflowSchema>;

/** One thing the people asked for, and what of the blueprint gives it to them. */
export const blueprintRequirementSchema = z.object({
  need: words(300).describe('One thing they asked for, in their words'),
  by: z
    .array(words(170))
    .max(8)
    .default([])
    .describe(
      'Names from this blueprint that do it: an object, "Object.Field", a rule, a move, a document, a report, a workflow, a scenario',
    ),
  missing: words(300).optional().describe('Only when it is not, or not wholly, done: what is missing, and what they can do instead'),
});
export type BlueprintRequirement = z.infer<typeof blueprintRequirementSchema>;

/**
 * A business system described in people's words: the objects it keeps, their fields, how records
 * move through stages, what it prints, reports and does by itself, and examples of how it must behave. The AI writes it, people can change it,
 * and plain code compiles it (compileBlueprint).
 */
export const blueprintSchema = z
  .object({
    summary: z.string().trim().min(1).max(4000),
    requirements: z.array(blueprintRequirementSchema).max(40).optional(),
    objects: z.array(blueprintObjectSchema).max(30),
    documents: z.array(blueprintDocumentSchema).max(10).optional(),
    reports: z.array(blueprintReportSchema).max(6).optional(),
    workflows: z.array(blueprintWorkflowSchema).max(12).optional(),
    scenarios: z.array(blueprintScenarioSchema).max(30).default([]),
  })
  .refine((b) => b.objects.length + (b.documents ?? []).length + (b.reports ?? []).length + (b.workflows ?? []).length > 0, {
    error: 'Give at least one object, document, report or workflow',
    path: ['objects'],
  });
export type Blueprint = z.infer<typeof blueprintSchema>;

/** The records of a system, before anything is built on them. */
export const blueprintRecordsSchema = z.object({
  summary: z.string().trim().min(1).max(4000),
  objects: z.array(blueprintObjectSchema).max(30),
});

const PARTS = ['object', 'document', 'report', 'workflow', 'scenario'] as const;

/** What to change in a blueprint. Whatever is not named stays exactly as it was. */
export const blueprintChangesSchema = z.object({
  summary: z.string().trim().min(1).max(4000).optional(),
  requirements: z.array(blueprintRequirementSchema).max(40).optional().describe('Only new or changed ones'),
  objects: z.array(blueprintObjectSchema).max(30).optional().describe('Only new or changed ones, each whole'),
  documents: z.array(blueprintDocumentSchema).max(10).optional().describe('Only new or changed ones, each whole'),
  reports: z.array(blueprintReportSchema).max(6).optional().describe('Only new or changed ones, each whole'),
  workflows: z.array(blueprintWorkflowSchema).max(12).optional().describe('Only new or changed ones, each whole'),
  scenarios: z.array(blueprintScenarioSchema).max(30).optional().describe('Only new or changed ones, each whole'),
  remove: z
    .array(z.object({ what: z.enum(PARTS), name: words(200) }))
    .max(60)
    .optional()
    .describe('What goes; to rename something, remove the old name and give it whole under the new one'),
});
export type BlueprintChanges = z.infer<typeof blueprintChangesSchema>;
export type BlueprintInput = z.input<typeof blueprintSchema>;
