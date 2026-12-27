import type { CommandContext } from '@ew/platform/commands';
import type { ObjectModel, RecordRepository } from '@ew/platform/data';
import { DomainError } from '@ew/shared/utils';

type Values = Readonly<Record<string, unknown>>;

/**
 * The values of fields that are taken from a linked record (ADR 0050): left empty, or their link was
 * changed in this save and they were not typed. A linked record the person may not read gives nothing.
 */
export async function filledFromLinks(
  deps: { readonly repo: Pick<RecordRepository, 'get'>; readonly models: ReadonlyMap<string, ObjectModel> },
  ctx: CommandContext,
  m: ObjectModel,
  values: Values,
  typed: Values,
  before?: Values,
): Promise<Record<string, unknown>> {
  const linked = new Map<string, Promise<Values>>();
  const recordAt = (link: string): Promise<Values> => {
    const found = linked.get(link) ?? readable(deps, ctx, m, link, values[link]);
    linked.set(link, found);
    return found;
  };
  const out: Record<string, unknown> = {};
  for (const f of m.fields) {
    const [link, source] = f.fillFrom?.split('.') ?? [];
    if (link === undefined || source === undefined || values[link] == null) continue;
    const empty = values[f.key] == null || values[f.key] === '';
    const moved = before !== undefined && before[link] !== values[link] && typed[f.key] === undefined;
    if (!empty && !moved) continue;
    const value = (await recordAt(link))[source];
    if (value != null) out[f.key] = value;
  }
  return out;
}

async function readable(
  deps: { readonly repo: Pick<RecordRepository, 'get'>; readonly models: ReadonlyMap<string, ObjectModel> },
  ctx: CommandContext,
  m: ObjectModel,
  link: string,
  id: unknown,
): Promise<Values> {
  const target = deps.models.get(m.fields.find((f) => f.key === link)?.target ?? '');
  const found =
    target && typeof id === 'string' ? await deps.repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, target, id) : undefined;
  if (!target || !found) return {};
  try {
    await ctx.access.assertRecord(target.object.key, found, 'read');
    return found.values;
  } catch (e) {
    if (e instanceof DomainError && (e.code === 'FORBIDDEN' || e.code === 'NOT_FOUND')) return {};
    throw e;
  }
}
