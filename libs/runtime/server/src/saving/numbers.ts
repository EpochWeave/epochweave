import type { CommandContext } from '@ew/platform/commands';
import type { ObjectModel, WriteGuards } from '@ew/platform/data';
import { settingReader, sequenceFormat } from '@ew/runtime/flows';
import type { FieldProps } from '@ew/shared/contracts';
import { type SavingDeps, dayOf } from './deps';

/** The counters a write needs: the pattern rendered with the record's values and its day. */
export function recordNumbers({ workspace, settings, clock }: SavingDeps) {
  return async (
    ctx: CommandContext,
    m: ObjectModel,
    due: readonly FieldProps[],
    values: Readonly<Record<string, unknown>>,
  ): Promise<NonNullable<WriteGuards['sequences']>[number][]> => {
    const ws = await settings.get(ctx.tenantId);
    const timeZone = ws.timeZone;
    const read = settingReader((await workspace(ctx.tenantId)).components, ws);
    return due.flatMap((field) => {
      // A pattern set in the module's settings replaces the field's own (ADR 0025).
      const chosen = field.sequence?.patternSetting !== undefined ? read(field.sequence.patternSetting) : null;
      const f = typeof chosen === 'string' && field.sequence ? { ...field, sequence: { ...field.sequence, pattern: chosen } } : field;
      if (!f.sequence) return [];
      const dated = f.sequence.date !== undefined ? values[f.sequence.date] : undefined;
      const day = dayOf(dated, timeZone, clock);
      const { prefix, render } = sequenceFormat(f.sequence, values, day);
      return [{ field: f.key, counter: `field:${m.object.key}.${f.key}`, prefix, render }];
    });
  };
}
