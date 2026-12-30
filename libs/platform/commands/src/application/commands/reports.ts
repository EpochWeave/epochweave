import { z } from 'zod';
import { reportPropsSchema, type ReportProps } from '@ew/shared/contracts';
import type { ObjectModel, RecordJson, RecordRepository } from '@ew/platform/data';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { openReports } from '../opens';
import { seenModels } from '../seen';
import { runReport, type CompareWith, type ReportData, type ReportResult } from '../report-runner';

/** What reports and dashboards are calculated with. */
export type ReportDeps = {
  people?: (tenantId: string) => Promise<readonly { readonly id: string; readonly name: string }[]>;
  repo: Pick<RecordRepository, 'groups' | 'list'>;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  reports: (tenantId: string) => Promise<ReadonlyMap<string, ReportProps>>;
  /** The workspace's time zone, for date-time buckets. */
  timeZone?: (tenantId: string) => Promise<string>;
  /** The workspace's base currency; reports show money in it. */
  baseCurrency?: (tenantId: string) => Promise<string>;
  /** Evaluate report formulas with the engine. */
  evaluate?: ReportData['evaluate'];
};

/** How a report's data is read for one caller: only records they may read count. */
function reportData(deps: ReportDeps) {
  const rc = (ctx: CommandContext): { tenantId: string; actor: CommandContext['actor'] } => ({ tenantId: ctx.tenantId, actor: ctx.actor });
  const restrictFor = async (ctx: CommandContext, object: string) => {
    const scope = await ctx.access.readScope(object);
    return scope.all ? undefined : { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids };
  };
  const dataFor = (
    ctx: CommandContext,
    models: ReadonlyMap<string, ObjectModel>,
    timeZone?: string,
    baseCurrency?: string,
  ): ReportData => ({
    model: (object) => models.get(object),
    groups: (m, q) => deps.repo.groups(rc(ctx), m, q),
    list: (m, q) => deps.repo.list(rc(ctx), m, q),
    ...(deps.evaluate ? { evaluate: deps.evaluate } : {}),
    ...(timeZone !== undefined ? { timeZone } : {}),
    ...(baseCurrency !== undefined ? { baseCurrency } : {}),
    restrict: (m) => restrictFor(ctx, m.object.key),
    relatedRestrict: async (m, relations) => {
      const out: Record<string, { ownedBy?: string; ids: readonly string[] }> = {};
      for (const rel of relations) {
        const target = m.fields.find((f) => f.key === rel)?.target;
        if (target === undefined) continue;
        const r = await restrictFor(ctx, target);
        if (r) out[rel] = r;
      }
      return out;
    },
    ...(deps.people ? { people: () => deps.people?.(ctx.tenantId) ?? Promise.resolve([]) } : {}),
    labels: async (m, ids, fields) => {
      const out = new Map<string, string>();
      if (ids.length === 0) return out;
      const scope = await restrictFor(ctx, m.object.key);
      // Readable: everything, the records given to the reader, or the ones they (or their agents) made.
      const readable = (r: RecordJson): boolean =>
        scope === undefined ||
        scope.ids.includes(r.id) ||
        (scope.ownedBy !== undefined &&
          ((r.createdBy.type === 'user' && r.createdBy.id === scope.ownedBy) ||
            (r.createdBy.type === 'agent' && (r.createdBy as { onBehalfOf?: string }).onBehalfOf === scope.ownedBy)));
      const keys = fields.length > 0 ? fields : [m.object.titleField ?? m.fields.find((f) => f.type === 'text')?.key ?? ''];
      for (let i = 0; i < ids.length; i += 500) {
        const page = await deps.repo.list(rc(ctx), m, { restrict: { ids: ids.slice(i, i + 500) }, limit: 500 });
        for (const r of page.records) {
          if (!readable(r)) continue;
          const parts = keys.map((k) => r.values[k]).filter((v) => typeof v === 'string' || typeof v === 'number');
          out.set(r.id, parts.join(' ') || r.id);
        }
      }
      return out;
    },
  });
  return { dataFor, rc };
}

/** Run report props (a saved report, a draft or a dashboard) for one caller. */
export function reportRunner(
  deps: ReportDeps,
): (
  ctx: CommandContext,
  id: string,
  props: ReportProps,
  period: { from?: string; to: string },
  compare?: CompareWith,
) => Promise<ReportResult> {
  const { dataFor } = reportData(deps);
  return async (ctx, id, props, period, compare) => {
    const pinned = await withoutClosed(deps, ctx, props);
    const result = await runReport(
      id,
      pinned.props,
      period,
      dataFor(
        ctx,
        await seenModels(ctx, await deps.models(ctx.tenantId)),
        deps.timeZone ? await deps.timeZone(ctx.tenantId) : undefined,
        deps.baseCurrency ? await deps.baseCurrency(ctx.tenantId) : undefined,
      ),
      compare ?? props.compare ?? 'none',
    );
    return pinned.closed ? { ...result, withheld: true } : result;
  };
}

/** A dashboard without the blocks that came from reports its reader does not open. */
async function withoutClosed(deps: ReportDeps, ctx: CommandContext, props: ReportProps): Promise<{ props: ReportProps; closed: boolean }> {
  if (!props.elements.some((b) => b.source !== undefined)) return { props, closed: false };
  const all = await deps.reports(ctx.tenantId);
  const open = await openReports(ctx, all);
  const elements = props.elements.filter((b) => b.source === undefined || !all.has(b.source.report) || open.has(b.source.report));
  return { props: { ...props, elements }, closed: elements.length < props.elements.length };
}

/**
 * Reports and grouped totals (ADR 0022). Every query is limited to what the caller may read: their
 * read scope on the reported object, and on each related object a filter or grouping goes through.
 */
export function reportCommands(deps: ReportDeps): AnyCommand[] {
  const { dataFor, rc } = reportData(deps);
  const run = reportRunner(deps);
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const pathSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/);
  const groupFilter = z.object({
    field: pathSchema,
    op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'isNull']),
    value: z.unknown().optional(),
  });
  const eitherFilter = groupFilter
    .extend({ or: z.array(groupFilter).min(1).max(5).optional() })
    .refine((f) => f.or === undefined || [f, ...f.or].every((x) => !x.field.includes('.')), {
      error: '"or" compares the fields of the object itself',
    });
  return [
    defineCommand({
      name: 'reports.list',
      title: 'Reports',
      description: 'The reports of this workspace (shared dashboards included, kind "dashboard"), with what each covers.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Sidebar > reports', ai: true },
      input: z.object({}),
      handler: async (ctx) =>
        [...(await openReports(ctx, await deps.reports(ctx.tenantId))).entries()].map(([id, r]) => ({
          id,
          name: r.name,
          kind: r.kind ?? 'report',
          ...(r.description !== undefined ? { description: r.description } : {}),
          objects: [...new Set(Object.values(r.datasets).map((d) => d.object))],
          period: r.period,
          blocks: r.elements
            .filter((b) => b.hidden !== true)
            .map((b) => ({ id: b.id, kind: b.kind, ...(b.title !== undefined ? { title: b.title } : {}) })),
        })),
    }),
    defineCommand({
      name: 'reports.run',
      title: 'Run a report',
      description:
        'Calculate a report for a period (from and to) or as of a date (to): every dataset its blocks show, compared with the period before or the same period last year when asked. Only records you may read count.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Report page', ai: true },
      input: z.object({
        report: z.string().regex(/^report:[a-zA-Z0-9._-]{3,160}$/),
        from: day.optional(),
        to: day,
        compare: z.enum(['none', 'previous', 'lastYear']).optional(),
      }),
      handler: async (ctx, i) => {
        const r = (await openReports(ctx, await deps.reports(ctx.tenantId))).get(i.report);
        if (!r) throw new DomainError('NOT_FOUND', `This workspace has no report ${i.report}`);
        return run(ctx, i.report, r, { ...(i.from !== undefined ? { from: i.from } : {}), to: i.to }, i.compare);
      },
    }),
    defineCommand({
      name: 'reports.preview',
      title: 'Preview a report',
      description:
        'Calculate a report that is not saved yet (a draft in edit mode, or one an assistant is building), with the same rules as a saved one. Only records you may read count.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Report > Edit (live preview)', ai: true },
      input: z.object({
        props: reportPropsSchema,
        from: day.optional(),
        to: day,
        compare: z.enum(['none', 'previous', 'lastYear']).optional(),
      }),
      handler: (ctx, i) => run(ctx, 'report:draft', i.props, { ...(i.from !== undefined ? { from: i.from } : {}), to: i.to }, i.compare),
    }),
    defineCommand({
      name: 'records.groups',
      title: 'Totals by group',
      description:
        'Count and add up records of an object, grouped by up to three fields; fields may be one relation away ("account.type"), and dates may be bucketed by day, week, month, quarter, year, weekday or hour. Measures count, sum, average, take the smallest or largest, or count distinct values, each optionally over only the records that pass its own filter. Order by a measure and keep the top rows. Only records you may read count.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Reports and dashboards', ai: true },
      input: z.object({
        object: z.string().regex(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/),
        groupBy: z
          .array(
            z.union([
              pathSchema,
              z.object({ field: pathSchema, bucket: z.enum(['day', 'week', 'month', 'quarter', 'year', 'weekday', 'hour']).optional() }),
            ]),
          )
          .max(3),
        sums: z.array(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/)).max(6),
        measures: z
          .array(
            z.object({
              name: z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/),
              op: z.enum(['count', 'sum', 'avg', 'min', 'max', 'countDistinct']),
              field: z
                .string()
                .regex(/^[a-z][a-zA-Z0-9]{0,62}$/)
                .optional(),
              filter: z.array(groupFilter).max(10).optional(),
            }),
          )
          .max(8)
          .optional(),
        filter: z.array(eitherFilter).max(20).optional(),
        orderBy: z.object({ measure: z.string(), direction: z.enum(['asc', 'desc']) }).optional(),
        top: z.number().int().min(1).max(500).optional(),
        limit: z.number().int().min(1).max(5000).optional(),
      }),
      handler: async (ctx, i) => {
        const models = await seenModels(ctx, await deps.models(ctx.tenantId));
        const m = models.get(i.object);
        if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${i.object}"`);
        const path = (p: string) => {
          const [first = '', second] = p.split('.');
          if (second === undefined) return { field: first };
          const target = m.fields.find((f) => f.key === first)?.target;
          const tm = target !== undefined ? models.get(target) : undefined;
          if (!tm) throw new DomainError('VALIDATION_FAILED', `${i.object} has no relation "${first}"`);
          return { field: second, via: { relation: first, model: tm } };
        };
        const data = dataFor(ctx, models);
        const keys = i.groupBy.map((g) => (typeof g === 'string' ? { field: g } : g));
        const relations = [
          ...new Set(
            [
              ...keys.map((k) => k.field),
              ...(i.filter ?? []).map((f) => f.field),
              ...(i.measures ?? []).flatMap((x) => (x.filter ?? []).map((f) => f.field)),
            ]
              .filter((p) => p.includes('.'))
              .map((p) => p.split('.')[0] ?? ''),
          ),
        ];
        const restrict = await data.restrict(m);
        const rows = await deps.repo.groups(rc(ctx), m, {
          groupBy: keys.map((k) => ({ ...path(k.field), ...(k.bucket !== undefined ? { bucket: k.bucket } : {}) })),
          sums: i.sums.map((s) => ({ name: s, field: s })),
          ...(i.measures
            ? {
                measures: i.measures.map((x) => ({
                  name: x.name,
                  op: x.op,
                  ...(x.field !== undefined ? { field: x.field } : {}),
                  ...(x.filter ? { filter: x.filter.map((f) => ({ ...path(f.field), op: f.op, value: f.value })) } : {}),
                })),
              }
            : {}),
          filter: (i.filter ?? []).map((f) => ({ ...path(f.field), op: f.op, value: f.value, or: f.or })),
          ...(restrict ? { restrict } : {}),
          relatedRestrict: await data.relatedRestrict(m, relations),
          ...(i.orderBy ? { orderBy: i.orderBy } : {}),
          ...(i.top !== undefined ? { top: i.top } : {}),
          ...(i.limit !== undefined ? { limit: i.limit } : {}),
          ...(deps.timeZone ? { timeZone: await deps.timeZone(ctx.tenantId) } : {}),
        });
        return { rows };
      },
    }),
  ];
}
