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
] as const;

const name = z.string().trim().min(1).max(80);

export const blueprintFieldSchema = z.object({
  name: name.describe('Label people see, such as "Monthly rent"'),
  type: z.enum(BLUEPRINT_FIELD_TYPES),
  required: z.boolean().optional(),
  description: z.string().max(300).optional(),
  options: z.array(name).max(40).optional().describe('Choices, for select and multiSelect'),
  linksTo: name.optional().describe('For relation: the name of the object it points to'),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional()
    .describe('For money with one fixed currency, an ISO code such as KES'),
});
export type BlueprintField = z.infer<typeof blueprintFieldSchema>;

export const blueprintFlowSchema = z.object({
  name: name.describe('Such as "Lease stages"'),
  start: name.describe('The state new records start in'),
  states: z
    .array(z.object({ name, final: z.boolean().optional() }))
    .min(2)
    .max(20),
  moves: z
    .array(z.object({ name: name.describe('An action, such as "Mark as signed"'), from: name, to: name }))
    .min(1)
    .max(40),
});
export type BlueprintFlow = z.infer<typeof blueprintFlowSchema>;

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
export type BlueprintAggregateFilter = z.infer<typeof blueprintAggregateFilterSchema>;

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
  message: z.string().trim().min(1).max(200).describe('What people are told when the rule does not hold'),
});
export type BlueprintRule = z.infer<typeof blueprintRuleSchema>;

export const blueprintObjectSchema = z.object({
  name: name.describe('Singular, such as "Lease"'),
  plural: name.describe('Such as "Leases"'),
  description: z.string().max(300).optional(),
  fields: z.array(blueprintFieldSchema).min(1).max(60),
  statusFlow: blueprintFlowSchema.optional(),
  rules: z.array(blueprintRuleSchema).max(30).optional(),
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

export const blueprintStepSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('create'), object: name, as: ref, values: values.optional() }),
  z.object({ do: z.literal('update'), record: ref, values }),
  z.object({ do: z.literal('move'), record: ref, move: name.describe('The name of a move of the status flow') }),
  z.object({ do: z.literal('check'), record: ref, field: name, equals: value.describe('For the status, the state name') }),
  z.object({ do: z.literal('cannotMove'), record: ref, move: name }),
  z.object({ do: z.literal('cannotCreate'), object: name, as: ref, values: values.optional() }),
]);
export type BlueprintStep = z.infer<typeof blueprintStepSchema>;

export const blueprintScenarioSchema = z.object({
  name: z.string().trim().min(1).max(200),
  steps: z.array(blueprintStepSchema).min(1).max(40),
});
export type BlueprintScenario = z.infer<typeof blueprintScenarioSchema>;

/**
 * A business system described in people's words: the objects it keeps, their fields, how records
 * move through stages, and examples of how it must behave. The AI writes it, people can change it,
 * and plain code compiles it (compileBlueprint).
 */
export const blueprintSchema = z.object({
  summary: z.string().trim().min(1).max(1000),
  objects: z.array(blueprintObjectSchema).min(1).max(30),
  scenarios: z.array(blueprintScenarioSchema).max(30).default([]),
});
export type Blueprint = z.infer<typeof blueprintSchema>;
export type BlueprintInput = z.input<typeof blueprintSchema>;
