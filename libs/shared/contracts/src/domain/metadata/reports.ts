/** Reports and dashboards. */
import { z } from 'zod';
import { hexColorSchema, PALETTE_PRESETS } from '../settings';
import { fieldPathSchema } from './field-path';
import { identSchema, objectKeySchema } from './names';

const reportFilterSchema = z.object({
  field: fieldPathSchema,
  op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'isNull']),
  value: z
    .union([
      z.string().max(200),
      z.number(),
      z.boolean(),
      z.array(z.union([z.string().max(200), z.number()])).max(50),
      /** A day relative to the report's date: { days: -30 } is thirty days before it. */
      z.object({ days: z.number().int().min(-36600).max(36600) }).strict(),
    ])
    .optional(),
});

/**
 * One row of a report: a section that totals the records matching its filter, one line per value of
 * `by` (each account) or a single line; a total of other rows; or a heading. `sign: -1` shows the
 * value the other way round (income as credit minus debit). Rows merge layer by layer by id.
 */
export const reportElementSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(['section', 'total', 'heading']),
  position: z.number().optional(),
  hidden: z.boolean().optional(),
  label: z.string().min(1).max(120),
  filter: z.array(reportFilterSchema).max(10).optional(),
  /** section: one line per value of this field (a relation shows its records). */
  by: fieldPathSchema.optional(),
  /** section with `by` on a relation: fields of the target that name each line ("code", "name"). */
  labelFields: z.array(identSchema).max(3).optional(),
  sign: z.union([z.literal(1), z.literal(-1)]).optional(),
  /** total: the rows it adds up, each with its sign. */
  of: z
    .array(z.object({ row: z.string().min(1).max(80), sign: z.union([z.literal(1), z.literal(-1)]).optional() }))
    .max(20)
    .optional(),
  /** section: leave out lines whose every cell is zero or empty. */
  hideEmpty: z.boolean().optional(),
});
export type ReportElement = z.infer<typeof reportElementSchema>;

/**
 * A statement (ADR 0022): sections of one object's records, a line per value of a field, signed
 * totals, current and comparison columns. A record's value is its sums added and subtracted.
 */
export const statementDatasetSchema = z.object({
  kind: z.literal('statement'),
  object: objectKeySchema,
  /** The date that puts a record in a period ("entry.date"). */
  date: fieldPathSchema,
  /** Filters every row shares ("entry.status" in posted, reversed). */
  filter: z.array(reportFilterSchema).max(10).optional(),
  /** Sums by name, each of a number or money field of the object. */
  sums: z.record(identSchema, identSchema),
  /** A record's value: these sums added, those subtracted. */
  value: z.object({ add: z.array(identSchema).max(6), subtract: z.array(identSchema).max(6).optional() }),
  /**
   * value: the signed value. positive / negative: the value in one of two columns by its sign (a
   * trial balance's debit and credit). Any sum name: that sum. `when: previous` is the comparison
   * period (the report's compare setting; for a statement without one, the period just before).
   */
  columns: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        label: z.string().min(1).max(60),
        show: z.string().regex(/^(value|positive|negative|[a-z][a-zA-Z0-9]{0,40})$/),
        when: z.enum(['current', 'previous']).optional(),
      }),
    )
    .min(1)
    .max(6),
  elements: z.array(reportElementSchema).max(200),
});
export type StatementDataset = z.infer<typeof statementDatasetSchema>;

export const REPORT_BUCKETS = ['day', 'week', 'month', 'quarter', 'year', 'weekday', 'hour'] as const;

export const REPORT_MEASURE_OPS = ['count', 'sum', 'avg', 'min', 'max', 'countDistinct'] as const;

/** Records of one object, grouped (up to two dimensions) and measured; formulas over the measures. */
export const groupsDatasetSchema = z.object({
  kind: z.literal('groups'),
  object: objectKeySchema,
  /** The date that puts a record in the period; without one the period does not apply. */
  date: fieldPathSchema.optional(),
  filter: z.array(reportFilterSchema).max(10).optional(),
  dimensions: z
    .array(
      z.object({
        id: identSchema,
        label: z.string().min(1).max(80).optional(),
        field: fieldPathSchema,
        bucket: z.enum(REPORT_BUCKETS).optional(),
        /** A relation's records are named by these fields of the target ("code", "name"). */
        labelFields: z.array(identSchema).max(3).optional(),
      }),
    )
    .max(2)
    .optional(),
  measures: z
    .array(
      z.object({
        id: identSchema,
        label: z.string().min(1).max(80),
        op: z.enum(REPORT_MEASURE_OPS),
        /** A field of the object; none for count. */
        field: identSchema.optional(),
        /** Only records that pass these count (a conditional measure). */
        filter: z.array(reportFilterSchema).max(10).optional(),
      }),
    )
    .min(1)
    .max(8),
  /** In the platform's formula language, over measure ids and earlier formulas. */
  formulas: z
    .array(
      z.object({
        id: identSchema,
        label: z.string().min(1).max(80),
        formula: z.string().min(1).max(2000),
        format: z.enum(['number', 'percent', 'money']).optional(),
      }),
    )
    .max(8)
    .optional(),
  sort: z.object({ by: z.string().min(1).max(64), direction: z.enum(['asc', 'desc']) }).optional(),
  top: z.number().int().min(1).max(100).optional(),
  /** With top: the rest added up into one Other row (count and sum measures). */
  other: z.boolean().optional(),
  /** Running totals along the first dimension. */
  cumulative: z.array(identSchema).max(8).optional(),
});
export type GroupsDataset = z.infer<typeof groupsDatasetSchema>;

/** A list of records (largest payments, overdue invoices). */
export const recordsDatasetSchema = z.object({
  kind: z.literal('records'),
  object: objectKeySchema,
  date: identSchema.optional(),
  filter: z.array(reportFilterSchema).max(10).optional(),
  fields: z.array(identSchema).min(1).max(8),
  sort: z.object({ field: identSchema, direction: z.enum(['asc', 'desc']) }).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type RecordsDataset = z.infer<typeof recordsDatasetSchema>;

export const reportDatasetSchema = z.discriminatedUnion('kind', [groupsDatasetSchema, statementDatasetSchema, recordsDatasetSchema]);
export type ReportDataset = z.infer<typeof reportDatasetSchema>;

export const REPORT_BLOCK_KINDS = [
  'kpi',
  'gauge',
  'progress',
  'line',
  'area',
  'bar',
  'stackedBar',
  'combo',
  'donut',
  'treemap',
  'funnel',
  'heatmap',
  'calendar',
  'scatter',
  'waterfall',
  'table',
  'pivot',
  'statement',
  'text',
] as const;
export type ReportBlockKind = (typeof REPORT_BLOCK_KINDS)[number];

/**
 * One block of a report: a dataset shown as one kind of visual. Blocks merge layer by layer by id,
 * so a workspace can change one block of a module's report.
 */
export const reportBlockSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(REPORT_BLOCK_KINDS),
  title: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  dataset: identSchema.optional(),
  /** Columns of twelve. */
  width: z.union([z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12)]).optional(),
  position: z.number().optional(),
  hidden: z.boolean().optional(),
  /** On a dashboard: the report and block it was pinned from (ADR 0036). */
  source: z.object({ report: z.string().regex(/^report:[a-zA-Z0-9._-]{3,160}$/), block: z.string().min(1).max(80) }).optional(),
  /** Measures or formulas of the dataset it shows (default: the first). */
  measures: z.array(identSchema).max(6).optional(),
  /**
   * Its own colours, replacing the report's: series in order, or the low and high (and middle) of a
   * heatmap or calendar.
   */
  colors: z.array(hexColorSchema).min(1).max(8).optional(),
  options: z
    .object({
      /** kpi: a sparkline over the dataset's first date dimension. */
      trend: z.boolean().optional(),
      /** kpi: the change against the comparison period. */
      compare: z.boolean().optional(),
      /** kpi, gauge, progress: a number, or a measure or formula id. */
      target: z.union([z.number(), identSchema]).optional(),
      /** A rise is bad news (costs): changes show the other way round. */
      lowerIsBetter: z.boolean().optional(),
      stacked: z.boolean().optional(),
      horizontal: z.boolean().optional(),
      /** bar, stackedBar: shares of 100%. */
      percent: z.boolean().optional(),
      /** combo: measures drawn as lines over the bars. */
      lines: z.array(identSchema).max(5).optional(),
      /** waterfall: the steps, each a statement row or a measure; a total step shows the running total. */
      steps: z
        .array(
          z.object({
            label: z.string().min(1).max(60),
            row: z.string().min(1).max(80).optional(),
            measure: identSchema.optional(),
            total: z.boolean().optional(),
            sign: z.union([z.literal(1), z.literal(-1)]).optional(),
          }),
        )
        .max(12)
        .optional(),
      /** table, pivot: a totals row. */
      totals: z.boolean().optional(),
      /** text: the words. */
      text: z.string().max(4000).optional(),
    })
    .strict()
    .optional(),
});
export type ReportBlock = z.infer<typeof reportBlockSchema>;

export const REPORT_RANGE_PRESETS = [
  'thisMonth',
  'lastMonth',
  'thisQuarter',
  'lastQuarter',
  'thisYear',
  'lastYear',
  'last30Days',
  'last90Days',
  'last12Months',
] as const;

export const REPORT_AS_OF_PRESETS = ['today', 'endOfLastMonth', 'endOfLastQuarter', 'endOfLastYear'] as const;

/**
 * A report (ADR 0024): named datasets and the blocks that show them, calculated when it is opened.
 * `period` says what the period control picks: a range, a date (everything up to it), or nothing.
 */
export const reportPropsSchema = z.object({
  name: z.string().min(1).max(120),
  /** dashboard: blocks pinned from other reports (ADR 0036). */
  kind: z.enum(['report', 'dashboard']).optional(),
  /** The roles that open it; everyone unless set. Whoever builds the workspace always does. */
  roles: z.array(z.string().min(1).max(60)).max(20).optional(),
  /** The first screen of its module: above the module's records in the sidebar. */
  front: z.boolean().optional(),
  description: z.string().max(2000).optional(),
  icon: z.string().max(40).optional(),
  period: z.enum(['range', 'asOf', 'none']),
  /** The report's colours, replacing the workspace's palette (spec settings-and-currency section 6). */
  palette: z
    .object({
      preset: z.enum(PALETTE_PRESETS).optional(),
      series: z.array(hexColorSchema).min(1).max(8).optional(),
      sequential: z.tuple([hexColorSchema, hexColorSchema]).optional(),
    })
    .optional(),
  defaultPeriod: z.enum([...REPORT_RANGE_PRESETS, ...REPORT_AS_OF_PRESETS]).optional(),
  /** What the page opens comparing with; people can change it. */
  compare: z.enum(['none', 'previous', 'lastYear']).optional(),
  datasets: z.record(identSchema, reportDatasetSchema),
  elements: z.array(reportBlockSchema).max(40),
});
export type ReportProps = z.infer<typeof reportPropsSchema>;
