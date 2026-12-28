import type { CommandContext, SavedRecord } from '@ew/platform/commands';
import { capacityOf, shortageError, takesMore, type CapacityBook, type CapacityModel, type ObjectModel } from '@ew/platform/data';

type Models = ReadonlyMap<string, ObjectModel>;

/**
 * Refuse saved records that take more of something than there is (ADR 0049). Looked at from both
 * sides: records that take it themselves, and records whose parts do, such as a booking and its items.
 */
export async function refuseShortages(
  deps: { readonly book: Pick<CapacityBook, 'shortages'>; readonly models: Models; readonly timeZone: () => Promise<string> },
  ctx: Pick<CommandContext, 'tenantId'>,
  m: ObjectModel,
  saved: readonly SavedRecord[],
): Promise<void> {
  for (const { side, capacity } of capacitiesTouching(deps.models, m)) {
    const ids = saved.filter((s) => takesMore(capacity, side, s.before, s.after)).map((s) => s.id);
    if (ids.length === 0) continue;
    const timeZone = await deps.timeZone();
    const found = await deps.book.shortages(ctx.tenantId, capacity, { side, ids }, timeZone);
    if (found) throw shortageError(capacity, found.period, found.short, timeZone);
  }
}

interface Touching {
  readonly side: 'holder' | 'parent';
  readonly capacity: CapacityModel;
}

function capacitiesTouching(models: Models, m: ObjectModel): Touching[] {
  return [...models.values()].flatMap((holder): Touching[] => {
    const capacity = holder.object.capacity ? capacityOf(models, holder) : undefined;
    if (!capacity) return [];
    if (holder.object.key === m.object.key) return [{ side: 'holder', capacity }];
    return capacity.parent?.model.object.key === m.object.key ? [{ side: 'parent', capacity }] : [];
  });
}
