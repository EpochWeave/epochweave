import type { FieldProps } from '@ew/shared/contracts';
import { withoutFields, type ObjectModel, type RecordJson } from '@ew/platform/data';
import { DomainError } from '@ew/shared/utils';
import type { CommandContext } from '../domain/command';

/** The object without the fields that the caller's role hides (ADR 0055): what every read must ask with. */
export async function seenModel(ctx: CommandContext, m: ObjectModel): Promise<ObjectModel> {
  return withoutFields(m, await ctx.access.hiddenFields(m.object.key));
}

export async function seenModels(ctx: CommandContext, models: ReadonlyMap<string, ObjectModel>): Promise<ReadonlyMap<string, ObjectModel>> {
  return new Map(await Promise.all([...models].map(async ([key, m]) => [key, await seenModel(ctx, m)] as const)));
}

/** Only the values of fields the reader sees. */
export function seenValues(m: ObjectModel, values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const { withheld } = m;
  return withheld ? Object.fromEntries(Object.entries(values).filter(([key]) => !withheld.keys.has(key))) : { ...values };
}

/** A whole record as its reader sees it. */
export function seenRecord(m: ObjectModel, r: RecordJson): RecordJson {
  const { withheld } = m;
  if (!withheld) return r;
  const values = Object.fromEntries(Object.entries(r.values).filter(([key]) => !withheld.keys.has(key)));
  const { assignedTo, ...rest } = r;
  const named = m.fields.some((f: FieldProps) => f.type === 'person' && f.assigns === true);
  return { ...rest, values, ...(assignedTo !== undefined && named ? { assignedTo } : {}) };
}

/** Nobody writes what they may not see: they could not tell what they replace. */
export function refuseHidden(m: ObjectModel, values: Readonly<Record<string, unknown>>): void {
  const key = Object.keys(values).find((k) => m.withheld?.keys.has(k));
  if (key === undefined) return;
  const label = m.withheld?.all.find((f) => f.key === key)?.label ?? key;
  throw new DomainError('FORBIDDEN', `Your role does not see ${label}, so it cannot change it`, { field: key });
}
