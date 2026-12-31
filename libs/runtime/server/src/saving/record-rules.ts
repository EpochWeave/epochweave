import { startingValues, withArticle } from '@ew/shared/contracts';
import type { CommandContext, RecordRulesPort } from '@ew/platform/commands';
import type { CapacityBook, ObjectModel, WriteGuards } from '@ew/platform/data';
import { type RecordRules, type RoleCheck, sameValue } from '@ew/runtime/flows';
import { DomainError } from '@ew/shared/utils';
import type { ExtensionRunner } from '../extensions';
import { calculatedRecords } from './calculated';
import { refuseShortages } from './capacity';
import { moneyConversions } from './conversions';
import { dayOf, type SavingDeps } from './deps';
import { filledFromLinks } from './fill-from';
import type { LinkedFor } from './linked-records';
import { recordNumbers } from './numbers';
import { checkingMany, independentOf, steadily } from './steady';

interface RecordRulesDeps extends SavingDeps {
  readonly extensions: ExtensionRunner;
  readonly capacity: CapacityBook;
  readonly linkedFor: LinkedFor;
  readonly conversions: ReturnType<typeof moneyConversions>;
  readonly calculated: ReturnType<typeof calculatedRecords>;
  readonly roles: (tenantId: string) => Promise<readonly { readonly key: string; readonly label: string }[]>;
}

/** Everything that decides whether and how a record is saved, for the record commands. */
export function recordRules(deps: RecordRulesDeps): RecordRulesPort {
  const { repo, workspace, settings, extensions, capacity, linkedFor, conversions } = deps;
  const { workOut, afterChange, together } = deps.calculated;
  const numbersFor = recordNumbers(deps);
  const rulesOf = async (tenantId: string): Promise<RecordRules> => (await workspace(tenantId)).rules;
  const filled = async (
    ctx: CommandContext,
    m: ObjectModel,
    values: Readonly<Record<string, unknown>>,
    typed: Readonly<Record<string, unknown>>,
    before?: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> =>
    filledFromLinks({ repo, models: (await workspace(ctx.tenantId)).models }, ctx, m, values, typed, before);
  const holds =
    (ctx: CommandContext): RoleCheck =>
    async (roles) => {
      if (await ctx.access.holdsAnyRole(roles)) return true;
      const known = await deps.roles(ctx.tenantId);
      return roles.map((key) => known.find((r) => r.key === key)?.label ?? key);
    };
  return {
    // Order on save: extensions prepare values, flows and validation models check, extensions validate.
    prepareCreate: async (ctx, m, values) => {
      const given = await extensions.prepare(ctx, m.object.key, 'create', values);
      const linked = { ...given, ...(await filled(ctx, m, given, given)) };
      const today = m.fields.some((f) => f.defaultValue !== undefined)
        ? dayOf(undefined, (await settings.get(ctx.tenantId)).timeZone, deps.clock)
        : '';
      const prepared = { ...linked, ...startingValues(m.fields, linked, today) };
      const ruled = (await rulesOf(ctx.tenantId)).prepareCreate(m.object.key, m.fields, prepared, await linkedFor(ctx, m, prepared));
      const out = { ...ruled, ...(await conversions(ctx, m, ruled, { typed: new Set(Object.keys(values)) })) };
      await extensions.validate(ctx, m.object.key, 'create', out);
      return out;
    },
    checkUpdate: async (ctx, m, current, changes) => {
      const given = await extensions.prepare(ctx, m.object.key, 'update', { ...current.values, ...changes }, current.values);
      const merged = { ...given, ...(await filled(ctx, m, given, changes, current.values)) };
      const next: Record<string, unknown> = { ...changes };
      for (const [k, v] of Object.entries(merged)) if (JSON.stringify(v) !== JSON.stringify(current.values[k])) next[k] = v;
      const saved = (await rulesOf(ctx.tenantId)).checkUpdate(
        m.object.key,
        m.fields,
        current.values,
        next,
        await linkedFor(ctx, m, { ...current.values, ...next }, current.id),
      );
      const converted = {
        ...saved,
        ...(await conversions(
          ctx,
          m,
          { ...current.values, ...saved },
          { before: current.values, typed: new Set(Object.keys(changes)), createdAt: current.createdAt },
        )),
      };
      await extensions.validate(ctx, m.object.key, 'update', { ...current.values, ...converted }, current.values);
      return converted;
    },
    afterMove: async (ctx, m, r, field) =>
      (await rulesOf(ctx.tenantId)).calculatesWith(m.object.key, field) ? ((await workOut(ctx, m, r)) ?? r) : r,
    afterChange,
    withinCapacity: async (ctx, m, saved) =>
      refuseShortages(
        {
          book: capacity,
          models: (await workspace(ctx.tenantId)).models,
          timeZone: async () => (await settings.get(ctx.tenantId)).timeZone,
        },
        ctx,
        m,
        saved,
      ),
    together,
    steadily,
    independent: async (ctx, m) => independentOf(await workspace(ctx.tenantId), m),
    checkingMany: checkingMany(repo, workspace),
    // ADR 0021: locked records and their lines, numbers from sequences.
    guards: async (ctx, m, kind, values, before) => {
      const view = await workspace(ctx.tenantId);
      if (kind === 'delete' && before) {
        const locked = view.rules.lockedState(m.object.key, before);
        if (locked)
          throw new DomainError('CONFLICT', `This ${m.object.labelSingular.toLowerCase()} is ${locked.label}, so it cannot be deleted`, {
            state: locked.state,
          });
      }
      const parents: NonNullable<WriteGuards['parents']>[number][] = [];
      // Changing only fields that stay editable when locked (a ledger line cleared by the bank)
      // leaves the parent's lock alone; anything else of a locked parent's line is refused.
      const changed = kind === 'update' && values && before ? Object.keys(values).filter((k) => !sameValue(values[k], before[k])) : [];
      const exempt =
        kind === 'update' && changed.length > 0 && changed.every((k) => m.fields.find((x) => x.key === k)?.editableWhenLocked === true);
      for (const pl of exempt ? [] : view.rules.parentLocks(m.fields)) {
        const pm = view.models.get(pl.target);
        if (!pm) continue;
        const ids = new Set([values?.[pl.relation], before?.[pl.relation]].filter((x): x is string => typeof x === 'string'));
        for (const id of ids)
          parents.push({
            model: pm,
            id,
            field: pl.field,
            blocked: pl.blocked,
            message: `This ${m.object.labelSingular.toLowerCase()} is part of ${withArticle(pm.object.labelSingular.toLowerCase())} that is ${pl.labels.join(' or ')}, so it cannot be changed`,
          });
      }
      const due = kind === 'create' && values ? view.rules.sequencesDue(m.fields, values, 'create') : [];
      const sequences = due.length > 0 && values ? await numbersFor(ctx, m, due, values) : [];
      return parents.length + sequences.length > 0 ? { parents, sequences } : undefined;
    },
    // Recompute a record's calculated fields now, also when it is locked: only derived values change.
    recalculate: async (ctx, m, r) => (await workOut(ctx, m, r)) ?? r,
    lockOf: async (ctx, m, r) => {
      const view = await workspace(ctx.tenantId);
      const own = view.rules.lockedState(m.object.key, r.values);
      if (own)
        return {
          reason: `This ${m.object.labelSingular.toLowerCase()} is ${own.label}`,
          editable: m.fields.filter((f) => f.editableWhenLocked === true).map((f) => f.key),
        };
      for (const pl of view.rules.parentLocks(m.fields)) {
        const pm = view.models.get(pl.target);
        const id = r.values[pl.relation];
        if (!pm || typeof id !== 'string') continue;
        const parent = await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, pm, id);
        const locked = parent ? view.rules.lockedState(pm.object.key, parent.values) : undefined;
        if (locked) return { reason: `Its ${pm.object.labelSingular.toLowerCase()} is ${locked.label}`, editable: [] };
      }
      return undefined;
    },
    transitionGuards: async (ctx, m, r, move) => {
      const view = await workspace(ctx.tenantId);
      const due = view.rules.sequencesDue(m.fields, r.values, { to: move.to });
      return {
        verify: async (tx) => {
          view.rules.recheck(m.object.key, m.fields, r.values, move, await linkedFor(ctx, m, r.values, r.id, tx));
        },
        sequences: due.length > 0 ? await numbersFor(ctx, m, due, r.values) : [],
      };
    },
    options: async (ctx, m, r) =>
      (await rulesOf(ctx.tenantId)).options(m.object.key, m.fields, r.values, holds(ctx), await linkedFor(ctx, m, r.values, r.id)),
    transition: async (ctx, m, r, event, field) =>
      (await rulesOf(ctx.tenantId)).transition(
        m.object.key,
        m.fields,
        r.values,
        event,
        holds(ctx),
        field,
        await linkedFor(ctx, m, r.values, r.id),
      ),
  };
}
