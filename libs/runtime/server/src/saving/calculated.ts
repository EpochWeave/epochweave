import type { ChangedRecord, CommandContext, RecordRulesPort } from '@ew/platform/commands';
import type { ObjectModel, RecordJson } from '@ew/platform/data';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { RecordRules, sameValue } from '@ew/runtime/flows';
import { DomainError } from '@ew/shared/utils';
import { moneyConversions } from './conversions';
import type { SavingDeps } from './deps';
import { filledFromLinks } from './fill-from';
import type { LinkedFor } from './linked-records';

/** Parts of one record read at a time. */
const PAGE = 500;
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
  /** The records that are part of one. */
  const partsOf = async (ctx: CommandContext, part: ObjectModel, via: string, id: string): Promise<string[]> => {
    const ids: string[] = [];
    let after: string | undefined;
    do {
      const page = await repo.list({ tenantId: ctx.tenantId, actor: ctx.actor }, part, {
        filter: [{ field: via, op: 'eq', value: id }],
        limit: PAGE,
        ...(after !== undefined ? { after } : {}),
      });
      ids.push(...page.records.map((r) => r.id));
      after = page.next;
    } while (after !== undefined);
    return ids;
  };
  /**
   * Records changed: work out the records that sum them or that they are part of, and then what sums those
   * (ADR 0048), and the parts that read what changed in them (ADR 0067). Each is worked out once per round, on
   * what is saved by then. Lines come before documents and documents before customers, always, so two saves wait
   * for each other instead of getting stuck. The change pipeline refuses circles, so it ends.
   */
  const afterChange: NonNullable<RecordRulesPort['afterChange']> = async (ctx, m, changed) => {
    const { rules, models } = await workspace(ctx.tenantId);
    const waiting = new Map<string, Set<string>>();
    const wait = (object: string, id: string): void => {
      waiting.set(object, (waiting.get(object) ?? new Set()).add(id));
    };
    const follow = async (of: ObjectModel, { id, before, after }: ChangedRecord): Promise<void> => {
      for (const { via, target } of rules.summedBy(of.object.key, of.fields))
        for (const values of [after, before]) {
          const to = values?.[via];
          if (typeof to === 'string') wait(target, to);
        }
      if (before === null || after === null) return;
      for (const { part, via, fields } of rules.partsReading(of.object.key, models)) {
        const parts = models.get(part);
        if (parts && fields.some((k) => !sameValue(before[k], after[k])))
          for (const one of await partsOf(ctx, parts, via, id)) wait(part, one);
      }
    };
    for (const x of changed) await follow(m, x);
    // What a part read of its whole may have changed while it was saved: with the whole held, it is read again.
    for (const { via } of rules.wholesRead(m.object.key)) {
      const whole = models.get(m.fields.find((f) => f.key === via)?.target ?? '');
      const ids = new Set(changed.flatMap(({ after }) => (typeof after?.[via] === 'string' ? [after[via]] : [])));
      if (!whole) continue;
      for (const id of [...ids].sort()) await repo.hold({ tenantId: ctx.tenantId, actor: ctx.actor }, whole, id);
      for (const { id, after } of changed) if (after !== null) wait(m.object.key, id);
    }
    while (waiting.size > 0) {
      const [object = ''] = [...waiting.keys()].sort(
        (a, b) => levelsAbove(b, rules, models) - levelsAbove(a, rules, models) || (a < b ? -1 : 1),
      );
      const ids = [...(waiting.get(object) ?? [])].sort();
      waiting.delete(object);
      const of = models.get(object);
      if (!of) continue;
      for (const id of ids) {
        const r = await repo.hold({ tenantId: ctx.tenantId, actor: ctx.actor }, of, id);
        const saved = r && (await workOut(ctx, of, r));
        if (!saved) continue;
        await refuseBroken(ctx, of, r, saved);
        await follow(of, { id, before: r.values, after: saved.values });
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
