import { z } from 'zod';
import { reportPropsSchema, type ReportBlock, type ReportProps } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { openReports } from '../opens';
import type { MetadataPipeline } from './ports';
import { reportRunner, type ReportDeps } from './reports';

export interface PersonalDashboardsPort {
  list(tenantId: string, userId: string): Promise<readonly { id: string; props: ReportProps; version: number }[]>;
  get(tenantId: string, userId: string, id: string): Promise<{ id: string; props: ReportProps; version: number }>;
  save(
    tenantId: string,
    userId: string,
    input: { id?: string; version?: number; props: ReportProps },
  ): Promise<{ id: string; version: number }>;
  remove(tenantId: string, userId: string, id: string): Promise<void>;
}

const sharedId = z.string().regex(/^report:[a-zA-Z0-9._-]{3,160}$/);
const personalId = z.string().regex(/^mine:[0-9a-f-]{36}$/);
const dashboardId = z.union([sharedId, personalId]);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const personOf = (actor: CommandContext['actor']): string => {
  if (actor.type === 'user') return actor.id;
  if (actor.type === 'agent') return actor.onBehalfOf;
  throw new DomainError('FORBIDDEN', 'Only people keep dashboards');
};

const blank = (name: string): ReportProps => ({
  name,
  kind: 'dashboard',
  period: 'range',
  defaultPeriod: 'thisMonth',
  datasets: {},
  elements: [],
});

/** Two values hold the same data, whatever order their keys are in. */
function sameJson(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(norm)
      : v !== null && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([, x]) => x !== undefined)
              .sort(([x], [y]) => x.localeCompare(y))
              .map(([k, x]) => [k, norm(x)]),
          )
        : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** A new id for a pinned block and its dataset: the dashboard's next free "pinN". */
function nextPin(props: ReportProps): string {
  const taken = new Set([...Object.keys(props.datasets), ...props.elements.map((e) => e.id)]);
  let n = 1;
  while (taken.has(`pin${String(n)}`)) n++;
  return `pin${String(n)}`;
}

/**
 * Copy one block of a report, with the dataset it shows, onto a dashboard (ADR 0036). The copy keeps
 * a link to where it came from; pinning the same block again replaces the copy.
 */
export function pinBlock(dashboard: ReportProps, reportId: string, report: ReportProps, blockId: string): ReportProps {
  const block = report.elements.find((b) => b.id === blockId);
  if (!block) throw new DomainError('NOT_FOUND', `${report.name} has no block "${blockId}"`);
  const earlier = dashboard.elements.find((b) => b.source?.report === reportId && b.source.block === blockId);
  const base = earlier ? removeBlock(dashboard, earlier.id) : dashboard;
  const id = earlier?.id ?? nextPin(base);
  const dataset = block.dataset !== undefined ? report.datasets[block.dataset] : undefined;
  if (block.dataset !== undefined && !dataset)
    throw new DomainError('VALIDATION_FAILED', `${report.name}: block "${blockId}" shows no dataset`);
  const position = earlier?.position ?? Math.max(-1, ...base.elements.map((b, i) => b.position ?? i)) + 1;
  // Blocks pinned from the same data share one copy, so the dashboard runs each query once.
  const same = dataset ? Object.entries(base.datasets).find(([, d]) => sameJson(d, dataset))?.[0] : undefined;
  const datasetId = same ?? id;
  const copy: ReportBlock = {
    ...block,
    id,
    width: block.width ?? (block.kind === 'kpi' ? 3 : 6),
    position,
    source: { report: reportId, block: blockId },
    ...(dataset ? { dataset: datasetId } : {}),
  };
  return reportPropsSchema.parse({
    ...base,
    datasets: dataset && same === undefined ? { ...base.datasets, [id]: dataset } : base.datasets,
    elements: [...base.elements, copy],
  });
}

/** Remove a block and the dataset no other block shows. */
export function removeBlock(dashboard: ReportProps, blockId: string): ReportProps {
  const block = dashboard.elements.find((b) => b.id === blockId);
  const elements = dashboard.elements.filter((b) => b.id !== blockId);
  const datasets = { ...dashboard.datasets };
  if (block?.dataset !== undefined && !elements.some((b) => b.dataset === block.dataset)) Reflect.deleteProperty(datasets, block.dataset);
  return { ...dashboard, datasets, elements };
}

/**
 * Dashboards (ADR 0036): reports whose blocks were pinned from other reports. Shared ones are
 * workspace reports with kind "dashboard" (changed with manageViews); personal ones belong to one
 * person. Both run like reports, so every block shows only what the person may read.
 */
export function dashboardCommands(deps: ReportDeps & { personal: PersonalDashboardsPort; pipeline: MetadataPipeline }): AnyCommand[] {
  const run = reportRunner(deps);
  const load = async (ctx: CommandContext, id: string): Promise<{ props: ReportProps; shared: boolean; version: number }> => {
    if (id.startsWith('mine:')) {
      const d = await deps.personal.get(ctx.tenantId, personOf(ctx.actor), id.slice('mine:'.length));
      return { props: d.props, shared: false, version: d.version };
    }
    const r = (await openReports(ctx, await deps.reports(ctx.tenantId))).get(id);
    if (r?.kind !== 'dashboard') throw new DomainError('NOT_FOUND', `This workspace has no dashboard ${id}`);
    return { props: r, shared: true, version: (await deps.pipeline.resolved(ctx.tenantId)).version };
  };
  const mayShare = async (ctx: CommandContext): Promise<void> => {
    if (!(await ctx.access.can('manageViews')))
      throw new DomainError('FORBIDDEN', 'Changing the workspace\'s dashboards needs the "manageViews" capability', {
        capability: 'manageViews',
      });
  };
  /** Save a dashboard where it lives: the workspace's metadata, or the person's own. */
  const store = async (
    ctx: CommandContext,
    id: string,
    props: ReportProps,
    version: number,
    title: string,
  ): Promise<{ id: string; version: number }> => {
    if (id.startsWith('mine:')) {
      const saved = await deps.personal.save(ctx.tenantId, personOf(ctx.actor), { id: id.slice('mine:'.length), version, props });
      return { id: `mine:${saved.id}`, version: saved.version };
    }
    await mayShare(ctx);
    const applied = await deps.pipeline.apply(
      ctx.tenantId,
      {
        title,
        source: ctx.actor.type === 'agent' ? 'ai' : 'user',
        ops: [{ op: 'upsertEntry', entry: { op: 'define', id, type: 'report', props } }],
      },
      ctx.actor,
      version,
    );
    return { id, version: applied.version };
  };
  const newSharedId = async (ctx: CommandContext, name: string): Promise<string> => {
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) || 'dashboard';
    const taken = new Set((await deps.reports(ctx.tenantId)).keys());
    let id = `report:dashboard.${slug}`;
    for (let n = 2; taken.has(id); n++) id = `report:dashboard.${slug}-${String(n)}`;
    return id;
  };

  return [
    defineCommand({
      name: 'dashboards.list',
      title: 'Dashboards',
      description: "The workspace's shared dashboards and your own, with how many blocks each has.",
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Reports; Pin to dashboard', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        const shared = [...(await openReports(ctx, await deps.reports(ctx.tenantId))).entries()]
          .filter(([, r]) => r.kind === 'dashboard')
          .map(([id, r]) => ({ id, name: r.name, shared: true, blocks: r.elements.filter((b) => b.hidden !== true).length }));
        const mine = (await deps.personal.list(ctx.tenantId, personOf(ctx.actor))).map((d) => ({
          id: `mine:${d.id}`,
          name: d.props.name,
          shared: false,
          blocks: d.props.elements.length,
        }));
        return [...shared, ...mine];
      },
    }),
    defineCommand({
      name: 'dashboards.get',
      title: 'A dashboard',
      description: 'A dashboard: its blocks with the report each came from, and the version to send back when saving.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Dashboard page', ai: true },
      input: z.object({ id: dashboardId }),
      handler: async (ctx, i) => ({ id: i.id, ...(await load(ctx, i.id)) }),
    }),
    defineCommand({
      name: 'dashboards.run',
      title: 'Run a dashboard',
      description: 'Calculate every block of a dashboard for one period (from and to), compared as asked. Only records you may read count.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Dashboard page', ai: true },
      input: z.object({ id: dashboardId, from: day.optional(), to: day, compare: z.enum(['none', 'previous', 'lastYear']).optional() }),
      handler: async (ctx, i) => {
        const { props } = await load(ctx, i.id);
        return run(ctx, i.id, props, { ...(i.from !== undefined ? { from: i.from } : {}), to: i.to }, i.compare);
      },
    }),
    defineCommand({
      name: 'dashboards.pin',
      title: 'Pin a block to a dashboard',
      description:
        "Copy one block of a report (with its data) onto a dashboard: an existing one (id), or a new one (name; shared: true makes it the workspace's, which needs manageViews). Pinning the same block again replaces it.",
      requires: 'member',
      readOnly: false,
      ai: true,
      forPeople: true,
      surfaces: { ui: 'Report > block > Pin to dashboard', ai: true },
      input: z.object({
        report: sharedId,
        block: z.string().min(1).max(80),
        to: z.union([
          z.object({ id: dashboardId }),
          z.object({ name: z.string().trim().min(1).max(120), shared: z.boolean().default(false) }),
        ]),
      }),
      handler: async (ctx, i) => {
        const report = (await openReports(ctx, await deps.reports(ctx.tenantId))).get(i.report);
        if (!report) throw new DomainError('NOT_FOUND', `This workspace has no report ${i.report}`);
        if ('id' in i.to) {
          const d = await load(ctx, i.to.id);
          return store(ctx, i.to.id, pinBlock(d.props, i.report, report, i.block), d.version, `Pin to ${d.props.name}`);
        }
        const props = pinBlock(blank(i.to.name), i.report, report, i.block);
        if (!i.to.shared) {
          const saved = await deps.personal.save(ctx.tenantId, personOf(ctx.actor), { props });
          return { id: `mine:${saved.id}`, version: saved.version };
        }
        await mayShare(ctx);
        const id = await newSharedId(ctx, i.to.name);
        return store(ctx, id, props, (await deps.pipeline.resolved(ctx.tenantId)).version, `New dashboard: ${i.to.name}`);
      },
    }),
    defineCommand({
      name: 'dashboards.save',
      title: 'Save a dashboard',
      description:
        'Save a dashboard as arranged in edit mode (name, period, blocks with widths and order). Send the version you read. Shared dashboards need manageViews.',
      requires: 'member',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Dashboard > Edit > Done', ai: true },
      input: z.object({ id: dashboardId, props: reportPropsSchema, version: z.number().int().min(0) }),
      handler: async (ctx, i) => {
        const { props: before } = await load(ctx, i.id);
        // Edit mode arranges and removes blocks; pinning is how blocks and their data arrive.
        const earlier = new Map(before.elements.map((b) => [b.id, b]));
        const elements = i.props.elements.flatMap((b) => {
          const was = earlier.get(b.id);
          if (!was) return [];
          const { dataset: _dataset, source: _source, ...look } = b;
          return [
            { ...look, ...(was.dataset !== undefined ? { dataset: was.dataset } : {}), ...(was.source ? { source: was.source } : {}) },
          ];
        });
        const used = new Set(elements.map((b) => b.dataset));
        const datasets = Object.fromEntries(Object.entries(before.datasets).filter(([k]) => used.has(k)));
        const props: ReportProps = { ...i.props, kind: 'dashboard', datasets, elements };
        return store(ctx, i.id, reportPropsSchema.parse(props), i.version, `Arrange ${props.name}`);
      },
    }),
    defineCommand({
      name: 'dashboards.remove',
      title: 'Delete a dashboard',
      description: 'Delete one of your dashboards, or a shared one (needs manageViews). The reports its blocks came from stay.',
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
      surfaces: { ui: 'Dashboard > Delete', ai: true },
      input: z.object({ id: dashboardId, version: z.number().int().min(0).optional() }),
      handler: async (ctx, i) => {
        if (i.id.startsWith('mine:')) {
          await deps.personal.remove(ctx.tenantId, personOf(ctx.actor), i.id.slice('mine:'.length));
          return { removed: true };
        }
        await load(ctx, i.id);
        await mayShare(ctx);
        const version = i.version ?? (await deps.pipeline.resolved(ctx.tenantId)).version;
        await deps.pipeline.apply(
          ctx.tenantId,
          { title: `Delete dashboard ${i.id}`, source: 'user', ops: [{ op: 'removeEntry', id: i.id }] },
          ctx.actor,
          version,
        );
        return { removed: true };
      },
    }),
  ];
}
