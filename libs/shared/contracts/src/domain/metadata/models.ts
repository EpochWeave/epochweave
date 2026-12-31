/** Calculation and validation models. */
import { z } from 'zod';
import { settingNameSchema } from '../settings';
import { identSchema, objectKeySchema, isoDateSchema } from './names';

/**
 * One element of a calculation model: input, value, parameter, table, function, check or example.
 * Elements merge layer by layer by `id`, so a module or tenant can change one value of a model
 * without restating the rest. The logic engine validates everything else (`model.check`).
 */
export const modelElementSchema = z.looseObject({
  id: z.string().regex(/^[a-zA-Z0-9._:-]{1,160}$/),
  kind: z.enum(['input', 'value', 'parameter', 'table', 'function', 'check', 'example']),
  name: z.string().min(1).max(200),
});

/**
 * A number a validation model reads about other records: how many there are, or the sum of one of
 * their fields, among the records of an object that match its filters. A filter compares a field of
 * those records with a constant or with a field of the record being checked ("this"; "id" is the
 * record itself). The record being checked is never one of them.
 */
export const modelAggregateSchema = z.object({
  measure: z.enum(['count', 'sum']),
  object: objectKeySchema,
  /** For a sum: the number or money field added up. */
  field: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]{0,62}$/)
    .optional(),
  where: z
    .array(
      z.object({
        /** A field of those records, or of a record one relation away ("payment.status"). */
        field: z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/),
        /** in: the field is one of `value` (a list). isNull: the field is empty (value true) or not (false). */
        op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'isNull']),
        /** A field of the record being checked, or "id" for the record itself. */
        this: z
          .string()
          .regex(/^[a-z][a-zA-Z0-9]{0,62}$/)
          .optional(),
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
      }),
    )
    .max(10),
});
export type ModelAggregate = z.infer<typeof modelAggregateSchema>;

/**
 * A calculation model: business logic as data, evaluated by the logic engine. Modules ship models,
 * rule packs and tenants patch their elements, the AI edits them through the same change pipeline.
 */
export const modelPropsSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(4000).optional(),
  /** The object the model calculates for, when it belongs to one. */
  object: objectKeySchema.optional(),
  /**
   * calculation: produces values. validation: its checks must hold (on save or transition).
   * routing: produces the path to take (approvals, assignment).
   */
  purpose: z.enum(['calculation', 'validation', 'routing']).default('calculation'),
  /** When the platform runs it. compute: when a module asks for it. */
  on: z.enum(['save', 'transition', 'manual', 'compute']).default('compute'),
  /** Models that play the same role share a group (e.g. "payroll.payslip"). */
  group: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)*$/)
    .max(80)
    .optional(),
  /** Inclusive validity window of this version of the model. */
  effectiveFrom: isoDateSchema.optional(),
  effectiveTo: isoDateSchema.optional(),
  /** Names returned when the model is evaluated; defaults to every value. */
  outputs: z.array(z.string().min(1).max(64)).optional(),
  elements: z.array(modelElementSchema).max(2000),
  /** Inputs computed from other records, by input name (validation models of an object). */
  aggregates: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/), modelAggregateSchema).optional(),
  /**
   * calculation: links to the record this one is part of whose fields the formula reads and follows: when they
   * change, this record is worked out again (ADR 0067). What is read and not named here is read on save only.
   */
  follows: z.array(identSchema).max(5).optional(),
  /**
   * Checks, by id, that also hold when other records change what they look at: a sale that would take the stock
   * of its product below nothing is refused. The others hold only when the record itself is saved.
   */
  alwaysHold: z
    .array(z.string().regex(/^[a-zA-Z0-9._:-]{1,160}$/))
    .max(200)
    .optional(),
  /** Inputs that count as 0 when they are empty: a number, an amount, or a sum over no records. */
  emptyIsZero: z
    .array(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/))
    .max(200)
    .optional(),
  /**
   * Inputs holding the calendar day of one of the object's date-time fields, in the workspace's
   * time zone, by input name: { startDay: "start" }. A date-time is then compared with dates by day.
   */
  days: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/), z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/)).optional(),
  /**
   * Inputs holding a setting, by input name: { baseCurrency: "workspace.baseCurrency",
   * pattern: "accounting.invoiceNumbering" }. The platform fills them when the model runs.
   */
  settings: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/), settingNameSchema).optional(),
  /**
   * Inputs holding the exchange rate from the currency of a money field to the base currency, on
   * the day of a date field (or today): { marketRate: { amount: "debitAmount", date: "date" } }.
   * 1 when the currencies match; empty when the amount is empty or no rate is known.
   */
  rates: z
    .record(
      z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/),
      z.object({
        amount: z
          .array(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/))
          .min(1)
          .max(4),
        date: z
          .string()
          .regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/)
          .optional(),
      }),
    )
    .optional(),
  enabled: z.boolean().optional(),
});
export type ModelProps = z.infer<typeof modelPropsSchema>;
