import { z } from 'zod';
import type { ObjectModel, RecordJson } from '@ew/platform/data';
import { DomainError, isDomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { objectKey, values } from './schemas';

/** Few enough that one call answers in seconds; a screen with more sends them a part at a time. */
const MOST = 100;
const ids = z
  .array(z.uuid())
  .min(1)
  .max(MOST)
  .transform((list) => [...new Set(list)]);

interface Refused {
  readonly id: string;
  readonly title: string;
  readonly message: string;
}
interface Outcome {
  readonly changed: number;
  readonly refused: readonly Refused[];
}
interface Move {
  readonly field: string;
  readonly event: string;
  readonly to: string;
  readonly allowed: boolean;
  readonly reasons: readonly string[];
}

/**
 * The same change to many records. Each is changed by the command for one record, with its rights, rules
 * and history, and one that is refused does not hold back the others.
 */
export function bulkCommands(deps: {
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  execute: (ctx: CommandContext, command: string, input: unknown) => Promise<unknown>;
}): AnyCommand[] {
  const each = async (
    ctx: CommandContext,
    object: string,
    list: readonly string[],
    act: (r: RecordJson) => Promise<void>,
  ): Promise<Outcome> => {
    const m = (await deps.models(ctx.tenantId)).get(object);
    if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${object}"`);
    const refused: Refused[] = [];
    const one = async (id: string): Promise<void> => {
      let title = '';
      const attempt = async (): Promise<void> => {
        const r = (await deps.execute(ctx, 'records.get', { object, id })) as RecordJson;
        const name = r.values[m.object.titleField ?? ''];
        title = typeof name === 'string' ? name : '';
        await act(r);
      };
      try {
        await attempt().catch(async (e: unknown) => {
          // Someone saved it in between: what is asked for goes on top of theirs.
          if (!isDomainError(e) || e.code !== 'VERSION_CONFLICT') throw e;
          await attempt();
        });
      } catch (e) {
        if (!isDomainError(e)) throw e;
        refused.push({ id, title, message: e.message });
      }
    };
    for (const id of list) await one(id);
    return { changed: list.length - refused.length, refused };
  };
  return [
    defineCommand({
      name: 'records.changeMany',
      title: 'Change many records',
      description: `Set the same field values on many records of an object, or move them all to a stage (up to ${String(MOST)} at a time). Records that cannot change are returned with the reason; the others are changed.`,
      requires: 'member',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Object list > select > Change or Move to', ai: true },
      input: z.object({
        object: objectKey,
        ids,
        change: z.union([
          z.object({ set: values }).strict(),
          z.object({ moveTo: z.object({ field: z.string().min(1).max(64), stage: z.string().min(1).max(60) }).strict() }).strict(),
        ]),
      }),
      handler: (ctx, { object, ids: list, change }) =>
        each(ctx, object, list, async (r) => {
          if ('set' in change) {
            await deps.execute(ctx, 'records.update', { object, id: r.id, version: r.version, values: change.set });
            return;
          }
          const { field, stage } = change.moveTo;
          if (r.values[field] === stage) return;
          const moves = (await deps.execute(ctx, 'records.transitions', { object, id: r.id })) as readonly Move[];
          const there = moves.filter((x) => x.field === field && x.to === stage);
          const move = there.find((x) => x.allowed);
          if (!move)
            throw new DomainError('INVALID_TRANSITION', there.flatMap((x) => x.reasons).join(' ') || 'It cannot go there from its stage');
          await deps.execute(ctx, 'records.transition', { object, id: r.id, version: r.version, event: move.event, field });
        }),
    }),
    defineCommand({
      name: 'records.deleteMany',
      title: 'Delete many records',
      description: `Delete many records of an object, kept in history (up to ${String(MOST)} at a time). Records that cannot be deleted are returned with the reason.`,
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
      surfaces: { ui: 'Object list > select > Delete', ai: true },
      input: z.object({ object: objectKey, ids }),
      handler: (ctx, { object, ids: list }) =>
        each(ctx, object, list, async (r) => {
          await deps.execute(ctx, 'records.delete', { object, id: r.id, version: r.version });
        }),
    }),
  ];
}
