import { z } from 'zod';
import type { ObjectModel, RecordJson, RecordSave } from '@ew/platform/data';
import { isFileField } from '@ew/platform/files';
import { DomainError, isDomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { refuseHidden, seenModel, seenRecord } from '../seen';
import { savingWith, type RecordRulesPort, type RecordStore } from './records';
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

interface BulkDeps {
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  repo: Pick<RecordStore, 'list' | 'saveMany' | 'removeMany'>;
  rules?: RecordRulesPort;
  execute: (ctx: CommandContext, command: string, input: unknown) => Promise<unknown>;
}

/** What is to be done to one record once it was checked; nothing when it is as asked already. */
type Checked = Omit<RecordSave, 'id' | 'version'> | undefined;

/**
 * The same change to many records, each by its own rights and rules, and one that is refused does not hold
 * back the others. All are checked first and then saved together. When the save itself refuses one, nothing
 * was saved, and they are done one by one by the commands for one record, which tell which it was.
 */
export function bulkCommands(deps: BulkDeps): AnyCommand[] {
  const { together, follow } = savingWith(deps.rules);
  const rc = (ctx: CommandContext) => ({ tenantId: ctx.tenantId, actor: ctx.actor });
  const model = async (ctx: CommandContext, object: string): Promise<ObjectModel> => {
    const m = (await deps.models(ctx.tenantId)).get(object);
    if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${object}"`);
    return m;
  };
  const titleOf = (m: ObjectModel, r: RecordJson): string => {
    const name = r.values[m.object.titleField ?? ''];
    return typeof name === 'string' ? name : '';
  };

  const oneByOne = async (
    ctx: CommandContext,
    m: ObjectModel,
    list: readonly string[],
    act: (r: RecordJson) => Promise<void>,
  ): Promise<Outcome> => {
    const refused: Refused[] = [];
    const one = async (id: string): Promise<void> => {
      let title = '';
      const attempt = async (): Promise<void> => {
        const r = (await deps.execute(ctx, 'records.get', { object: m.object.key, id })) as RecordJson;
        title = titleOf(m, r);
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

  const atOnce = async (
    ctx: CommandContext,
    m: ObjectModel,
    list: readonly string[],
    action: 'update' | 'delete',
    /** What a record will hold, for the records it will link to. */
    held: (r: RecordJson) => Readonly<Record<string, unknown>>,
    check: (r: RecordJson, visible: ObjectModel) => Promise<Checked>,
    save: (checked: readonly (RecordSave & { readonly record: RecordJson })[]) => Promise<void>,
  ): Promise<Outcome> => {
    const found = new Map(
      (await deps.repo.list(rc(ctx), m, { restrict: { ids: list }, limit: list.length })).records.map((r) => [r.id, r] as const),
    );
    const records = [...found.values()];
    const may = new Map((await ctx.access.canRecords(m.object.key, records, action)).map((ok, i) => [records[i]?.id, ok]));
    const visible = await seenModel(ctx, m);
    const refusals = new Map<string, Refused>();
    const checked: (RecordSave & { readonly record: RecordJson })[] = [];
    const checkAll = async (): Promise<void> => {
      for (const id of list) {
        const r = found.get(id);
        let title = '';
        try {
          if (!r) throw new DomainError('NOT_FOUND', `No ${m.object.key} record ${id}`);
          if (may.get(id) !== true) {
            // Whoever cannot even read it is not told its name.
            if (await ctx.access.canRecord(m.object.key, r, 'read')) title = titleOf(m, seenRecord(visible, r));
            await ctx.access.assertRecord(m.object.key, r, action);
          }
          title = titleOf(m, seenRecord(visible, r));
          const change = await check(r, visible);
          if (change) checked.push({ ...change, id, version: r.version, record: r });
        } catch (e) {
          if (!isDomainError(e)) throw e;
          refusals.set(id, { id, title, message: e.message });
        }
      }
    };
    await (deps.rules?.checkingMany?.(ctx, m, records.map(held), checkAll) ?? checkAll());
    if (checked.length > 0) await together(ctx, () => save(checked));
    const refused = list.flatMap((id) => refusals.get(id) ?? []);
    return { changed: list.length - refused.length, refused };
  };

  /** Many at once, or one by one when that is refused as a whole. */
  const many = async (
    ctx: CommandContext,
    m: ObjectModel,
    batch: () => Promise<Outcome>,
    singly: () => Promise<Outcome>,
  ): Promise<Outcome> => {
    const run = async (): Promise<Outcome> => {
      // A rule that counts others of its kind must see those that were changed before it.
      if ((await deps.rules?.independent?.(ctx, m)) === false) return singly();
      try {
        return await batch();
      } catch (e) {
        if (!isDomainError(e)) throw e;
        return singly();
      }
    };
    return deps.rules?.steadily?.(run) ?? run();
  };
  const followSaved = async (
    ctx: CommandContext,
    m: ObjectModel,
    saved: readonly { readonly before: RecordJson; readonly after: RecordJson }[],
  ): Promise<void> => {
    await follow(
      ctx,
      m,
      saved.map((s) => ({ id: s.after.id, before: s.before.values, after: s.after.values })),
    );
  };

  const setAll = async (ctx: CommandContext, object: string, list: readonly string[], set: Record<string, unknown>): Promise<Outcome> => {
    const m = await model(ctx, object);
    const singly = (): Promise<Outcome> =>
      oneByOne(ctx, m, list, async (r) => {
        await deps.execute(ctx, 'records.update', { object, id: r.id, version: r.version, values: set });
      });
    // A file belongs to one record, and what becomes of it is settled with that record.
    if (m.fields.some((f) => isFileField(f) && f.key in set)) return singly();
    return many(
      ctx,
      m,
      () =>
        atOnce(
          ctx,
          m,
          list,
          'update',
          (r) => ({ ...r.values, ...set }),
          async (r, visible) => {
            refuseHidden(visible, set);
            const values = deps.rules ? await deps.rules.checkUpdate(ctx, m, r, set) : set;
            const guards = await deps.rules?.guards?.(ctx, m, 'update', { ...r.values, ...values }, r.values);
            return { values, ...(guards ? { guards } : {}) };
          },
          async (checked) => {
            await followSaved(ctx, m, await deps.repo.saveMany(rc(ctx), m, checked));
          },
        ),
      singly,
    );
  };

  const moveAll = async (
    ctx: CommandContext,
    object: string,
    list: readonly string[],
    { field, stage }: { field: string; stage: string },
  ): Promise<Outcome> => {
    const m = await model(ctx, object);
    const chosen = (moves: readonly Move[]): Move => {
      const there = moves.filter((x) => x.field === field && x.to === stage);
      const move = there.find((x) => x.allowed);
      if (!move)
        throw new DomainError('INVALID_TRANSITION', there.flatMap((x) => x.reasons).join(' ') || 'It cannot go there from its stage');
      return move;
    };
    const singly = (): Promise<Outcome> =>
      oneByOne(ctx, m, list, async (r) => {
        if (r.values[field] === stage) return;
        const move = chosen((await deps.execute(ctx, 'records.transitions', { object, id: r.id })) as readonly Move[]);
        await deps.execute(ctx, 'records.transition', { object, id: r.id, version: r.version, event: move.event, field });
      });
    const { rules } = deps;
    if (!rules) return singly();
    return many(
      ctx,
      m,
      () =>
        atOnce(
          ctx,
          m,
          list,
          'update',
          (r) => r.values,
          async (r, visible) => {
            if (r.values[field] === stage && visible.withheld?.keys.has(field) !== true) return undefined;
            const seen = ((await rules.options(ctx, m, r)) as readonly Move[]).filter((o) => visible.withheld?.keys.has(o.field) !== true);
            const move = await rules.transition(ctx, m, r, chosen(seen).event, field);
            const guards = await rules.transitionGuards?.(ctx, m, r, move);
            return { move, ...(guards ? { guards } : {}) };
          },
          async (checked) => {
            const saved = await deps.repo.saveMany(rc(ctx), m, checked);
            const settled: { before: RecordJson; after: RecordJson }[] = [];
            for (const s of saved) settled.push({ before: s.before, after: (await rules.afterMove?.(ctx, m, s.after, field)) ?? s.after });
            await followSaved(ctx, m, settled);
          },
        ),
      singly,
    );
  };

  const deleteAll = async (ctx: CommandContext, object: string, list: readonly string[]): Promise<Outcome> => {
    const m = await model(ctx, object);
    return many(
      ctx,
      m,
      () =>
        atOnce(
          ctx,
          m,
          list,
          'delete',
          (r) => r.values,
          async (r) => {
            const guards = await deps.rules?.guards?.(ctx, m, 'delete', null, r.values);
            return guards ? { guards } : {};
          },
          async (checked) => {
            await deps.repo.removeMany(rc(ctx), m, checked);
            await deps.rules?.afterChange?.(
              ctx,
              m,
              checked.map((x) => ({ id: x.record.id, before: x.record.values, after: null })),
            );
          },
        ),
      () =>
        oneByOne(ctx, m, list, async (r) => {
          await deps.execute(ctx, 'records.delete', { object, id: r.id, version: r.version });
        }),
    );
  };
  return [
    defineCommand({
      name: 'records.changeMany',
      title: 'Change many records',
      description: `Set the same field values on many records of an object, or move them all to a stage (up to ${String(MOST)} at a time). Records that cannot change are returned with the reason; the others are changed.`,
      requires: 'member',
      readOnly: false,
      ai: true,
      acts: 'update',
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
        'set' in change ? setAll(ctx, object, list, change.set) : moveAll(ctx, object, list, change.moveTo),
    }),
    defineCommand({
      name: 'records.deleteMany',
      title: 'Delete many records',
      description: `Delete many records of an object, kept in history (up to ${String(MOST)} at a time). Records that cannot be deleted are returned with the reason.`,
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
      acts: 'delete',
      surfaces: { ui: 'Object list > select > Delete', ai: true },
      input: z.object({ object: objectKey, ids }),
      handler: (ctx, { object, ids: list }) => deleteAll(ctx, object, list),
    }),
  ];
}
