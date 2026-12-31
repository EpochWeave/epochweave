import type { CommandContext, RecordRulesPort } from '@ew/platform/commands';
import type { ObjectModel, RecordJson } from '@ew/platform/data';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { RecordRules, sameValue } from '@ew/runtime/flows';
import { DomainError } from '@ew/shared/utils';
import { moneyConversions } from './conversions';
import type { SavingDeps } from './deps';
import { filledFromLinks } from './fill-from';
import type { LinkedFor } from './linked-records';

/** Tries to save a change that others are in the way of. */
const SAVE_ATTEMPTS = 3;
const isDeadlock = (e: unknown): boolean => typeof e === 'object' && e !== null && 'code' in e && e.code === '40P01';

/** How many levels of records sum an object: a line below an invoice below a customer has two. */
function levelsAbove(object: string, rules: RecordRules, models: ReadonlyMap<string, ObjectModel>, below: readonly string[] = []): number {
  const above = rules.summedBy(object, models.get(object)?.fields ?? []).filter((s) => s.target !== object && !below.includes(s.target));
  return above.reduce((most, s) => Math.max(most, 1 + levelsAbove(s.target, rules, models, [...below, object])), 0);
}

interface CalculatedDeps extends Pick<SavingDeps, 'repo' | 'workspace'> {
  readonly db: TenantDatabase;
  readonly linkedFor: LinkedFor;
  readonly conversions: ReturnType<typeof moneyConversions>;
}

/** Calculated fields that follow from other records, kept right when those change (ADR 0048). */
export function calculatedRecords({ repo, workspace, db, linkedFor, conversions }: CalculatedDeps) {
  /**
   * Work a record's calculated fields out now, also when it is locked, and save what changed: the record
   * as saved, or nothing when all was right. `keep`: a locked record only gains values it did not have, and
   * a field that is copied from a linked record is filled where it is empty.
   */
  const workOut = async (ctx: CommandContext, m: ObjectModel, r: RecordJson, keep = false): Promise<RecordJson | undefined> => {
    const view = await workspace(ctx.tenantId);
    const calculated = view.rules.calculatedFields(m.object.key, m.fields);
    const changes = keep ? await filledFromLinks({ repo, models: view.models }, ctx, m, r.values, {}) : {};
    if (calculated.length === 0 && Object.keys(changes).length === 0) return undefined;
    const locked = view.rules.lockedState(m.object.key, r.values) !== undefined;
    const values = { ...r.values, ...changes };
    const next = view.rules.calculate(m.object.key, m.fields, values, await linkedFor(ctx, m, values, r.id));
    for (const k of calculated) {
      const fixed = keep && locked && (r.values[k] ?? null) !== null;
      if (!fixed && !sameValue(next[k], r.values[k])) changes[k] = next[k];
    }
    if (!(keep && locked))
      Object.assign(changes, await conversions(ctx, m, { ...r.values, ...changes }, { before: r.values, createdAt: r.createdAt, locked }));
    if (Object.keys(changes).length === 0) return undefined;
    return repo.update({ tenantId: ctx.tenantId, actor: ctx.actor }, m, r.id, r.version, changes);
  };
  /** Refuse what would break a check of a record that sums it, and say which record, to those who may see it. */
  const refuseBroken = async (ctx: CommandContext, m: ObjectModel, before: RecordJson, after: RecordJson): Promise<void> => {
    const { rules } = await workspace(ctx.tenantId);
    if (!rules.guardsFigures(m.object.key)) return;
    const linked = await linkedFor(ctx, m, after.values, after.id);
    const messages = rules.brokenByOthers(m.object.key, m.fields, before.values, after.values, linked);
    if (messages.length === 0) return;
    const title = m.object.titleField ?? '';
    const seen = (await ctx.access.canRecord(m.object.key, after, 'read')) && !(await ctx.access.hiddenFields(m.object.key)).has(title);
    const name = after.values[title];
    throw new DomainError(
      'VALIDATION_FAILED',
      `${seen && typeof name === 'string' && name !== '' ? `${name}: ` : ''}${messages.join('; ')}`,
      {
        object: m.object.key,
      },
    );
  };
  /**
   * Records changed: work out the records that sum them or that they are part of, and then what sums those
   * (ADR 0048). Each is worked out once per round, on what is saved by then. Lines come before documents
   * and documents before customers, always, so two saves wait for each other instead of getting stuck. The
   * change pipeline refuses circles, so it ends.
   */
  const afterChange: NonNullable<RecordRulesPort['afterChange']> = async (ctx, changed, held) => {
    const { rules, models } = await workspace(ctx.tenantId);
    const waiting = new Map<string, Set<string>>();
    const follow = (m: ObjectModel, versions: typeof held): void => {
      for (const { via, target } of rules.summedBy(m.object.key, m.fields))
        for (const values of versions) {
          const id = values?.[via];
          if (typeof id === 'string') waiting.set(target, (waiting.get(target) ?? new Set()).add(id));
        }
    };
    follow(changed, held);
    while (waiting.size > 0) {
      const [object = ''] = [...waiting.keys()].sort(
        (a, b) => levelsAbove(b, rules, models) - levelsAbove(a, rules, models) || (a < b ? -1 : 1),
      );
      const ids = [...(waiting.get(object) ?? [])].sort();
      waiting.delete(object);
      const m = models.get(object);
      if (!m) continue;
      for (const id of ids) {
        const r = await repo.hold({ tenantId: ctx.tenantId, actor: ctx.actor }, m, id);
        const saved = r && (await workOut(ctx, m, r));
        if (!saved) continue;
        await refuseBroken(ctx, m, r, saved);
        follow(m, [saved.values, r.values]);
      }
    }
  };
  const together: NonNullable<RecordRulesPort['together']> = async (ctx, save) => {
    for (let attempt = 1; ; attempt += 1) {
      const part = db.joins(ctx.tenantId);
      try {
        return await db.joined(ctx.tenantId, { holdEvents: false }, save);
      } catch (e) {
        // Two saves held what the other needed, and the database undid this one: run it again.
        if (part || attempt === SAVE_ATTEMPTS || !isDeadlock(e)) throw e;
      }
    }
  };
  return { workOut, afterChange, together };
}
