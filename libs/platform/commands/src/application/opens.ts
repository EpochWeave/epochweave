import type { ReportProps } from '@ew/shared/contracts';
import type { CommandContext } from '../domain/command';

/**
 * Whether someone opens what is kept to some roles, such as a report: they hold one of them, or they build the
 * workspace and could change who does. Without roles everyone does.
 */
export async function opens(ctx: CommandContext, props: { readonly roles?: unknown }): Promise<boolean> {
  const { roles } = props;
  if (!Array.isArray(roles) || roles.length === 0) return true;
  const keys = roles.filter((r): r is string => typeof r === 'string');
  return (await ctx.access.can('manageMetadata')) || (await ctx.access.holdsAnyRole(keys));
}

/** The reports and shared dashboards someone opens. To them the others are not there. */
export async function openReports(ctx: CommandContext, all: ReadonlyMap<string, ReportProps>): Promise<ReadonlyMap<string, ReportProps>> {
  const open = await Promise.all([...all].map(async ([id, r]) => ((await opens(ctx, r)) ? ([[id, r]] as const) : [])));
  return new Map(open.flat());
}
