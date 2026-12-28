import type { CommandContext } from '@ew/platform/commands';
import type { ObjectModel, TxReader } from '@ew/platform/data';
import { settingReader, RecordRules, dayIn, type LinkedRecords } from '@ew/runtime/flows';
import { DomainError } from '@ew/shared/utils';
import { type SavingDeps, dayOf } from './deps';

/** What a record's rules read besides the record itself, as `linkedFor` gives it. */
export type LinkedFor = (
  ctx: CommandContext,
  m: ObjectModel,
  values: Readonly<Record<string, unknown>>,
  id?: string,
  /** Inside a write's transaction, aggregates are read on its connection (ADR 0021). */
  tx?: TxReader,
  /** Rules that are not saved yet, to try them. */
  draft?: RecordRules,
) => Promise<LinkedRecords>;

/**
 * Linked records the object's rules read, as the caller sees them: a record the caller may not
 * read is empty to the rule, so rules never reveal more than the person could open.
 * Aggregates count across the whole workspace, whatever the caller may read: a rule such as "no
 * double booking" must see every booking to hold. Only the rule's own message reaches the caller
 * (ADR 0016).
 */
export function linkedRecords({ repo, workspace, settings, rates, clock }: SavingDeps): LinkedFor {
  // The rate a model input asks for: from the currency of the first amount given to the base
  // currency, on the day of its date field (one relation away allowed), else today.
  const rateInput = async (
    ctx: CommandContext,
    m: ObjectModel,
    r: { amount: readonly string[]; date?: string },
    values: Readonly<Record<string, unknown>>,
    base: string,
    timeZone: string,
  ): Promise<string | null> => {
    const money = r.amount.map((k) => values[k]).find((v) => typeof v === 'object' && v !== null && 'currency' in v) as
      { currency: string } | undefined;
    if (!money) return null;
    if (money.currency === base) return '1';
    let dated: unknown;
    if (r.date !== undefined) {
      const [first = '', sub] = r.date.split('.');
      if (sub === undefined) dated = values[first];
      else {
        const target = m.fields.find((f) => f.key === first)?.target;
        const tm = target !== undefined ? (await workspace(ctx.tenantId)).models.get(target) : undefined;
        const id = values[first];
        const rec = tm && typeof id === 'string' ? await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, id) : null;
        dated = rec?.values[sub];
      }
    }
    const day = dayOf(dated, timeZone, clock);
    return rates.rate(ctx.tenantId, money.currency, base, day);
  };
  return async (ctx, m, values, id, tx, draft) => {
    const view = await workspace(ctx.tenantId);
    const rules = draft ?? view.rules;
    const out: Record<string, unknown> = {};
    const wanted = rules.settingsFor(m.object.key);
    const rateInputs = rules.ratesFor(m.object.key);
    if (wanted.length > 0 || rateInputs.length > 0) {
      const ws = await settings.get(ctx.tenantId);
      const read = settingReader(view.components, ws);
      for (const st of wanted) out[st.name] = read(st.setting);
      for (const r of rateInputs) out[r.name] = await rateInput(ctx, m, r, values, ws.locale.baseCurrency, ws.timeZone);
    }
    const days = rules.daysFor(m.object.key);
    if (days.length > 0) {
      // A date-time's calendar day, as the workspace sees it.
      const timeZone = (await settings.get(ctx.tenantId)).timeZone;
      for (const d of days) out[d.name] = dayIn(values[d.field], timeZone);
    }
    for (const { name, spec } of rules.aggregatesFor(m.object.key)) {
      const tm = view.models.get(spec.object);
      if (!tm) {
        out[name] = null;
        continue;
      }
      const filter = spec.where.map((w) => ({
        field: w.field,
        op: w.op,
        value: w.value !== undefined ? w.value : w.this === 'id' ? (id ?? null) : (values[w.this ?? ''] ?? null),
      }));
      if (filter.some((w) => w.field.includes('.'))) {
        // A filter one relation away ("payment.status"): the grouped query joins the related records.
        const via = (path: string) => {
          const [first = '', second] = path.split('.');
          if (second === undefined) return { field: first };
          const target = tm.fields.find((x) => x.key === first)?.target;
          const rm = target !== undefined ? view.models.get(target) : undefined;
          if (!rm) throw new DomainError('VALIDATION_FAILED', `${tm.object.key} has no relation "${first}"`);
          return { field: second, via: { relation: first, model: rm } };
        };
        const q = {
          groupBy: [],
          sums: spec.measure === 'sum' && spec.field !== undefined ? [{ name: 'v', field: spec.field }] : [],
          filter: filter.map((w) => ({ ...via(w.field), op: w.op, value: w.value })),
          ...(id !== undefined ? { exclude: id } : {}),
        };
        const [row] = tx ? await tx.groups(tm, q) : await repo.groups({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, q);
        if (spec.measure === 'count') out[name] = row?.count ?? 0;
        else {
          const v = row?.sums['v'] ?? null;
          const cur = row?.currencies['v'] ?? null;
          out[name] = v === null ? null : cur !== null ? { amount: v, currency: cur } : v;
        }
        continue;
      }
      const query = {
        measure: spec.measure,
        ...(spec.field !== undefined ? { field: spec.field } : {}),
        filter,
        ...(id !== undefined ? { exclude: id } : {}),
      };
      out[name] = tx ? await tx.aggregate(tm, query) : await repo.aggregate({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, query);
    }
    for (const k of rules.linkedFields(m.object.key)) {
      const target = m.fields.find((f) => f.key === k)?.target;
      const tm = target !== undefined ? view.models.get(target) : undefined;
      const id = values[k];
      out[k] = null;
      if (!tm || typeof id !== 'string') continue;
      const r = await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, id);
      if (!r) continue;
      try {
        await ctx.access.assertRecord(tm.object.key, r, 'read');
        out[k] = { ...r.values, id: r.id };
      } catch {
        // Not readable by this person: empty to the rule.
      }
    }
    // Two links deep ("Loan.Member"): the second record is loaded the same way, with the caller's access.
    for (const { link, sub } of rules.deepLinks(m.object.key)) {
      const first = out[link] as Record<string, unknown> | null | undefined;
      if (!first) continue;
      const linkTargetKey = m.fields.find((f) => f.key === link)?.target;
      const target = linkTargetKey !== undefined ? view.models.get(linkTargetKey)?.fields.find((f) => f.key === sub)?.target : undefined;
      const tm = target !== undefined ? view.models.get(target) : undefined;
      const id = first[sub];
      let second: Record<string, unknown> | null = null;
      if (tm && typeof id === 'string') {
        const r = await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, id);
        if (r) {
          try {
            await ctx.access.assertRecord(tm.object.key, r, 'read');
            second = { ...r.values, id: r.id };
          } catch {
            // Not readable by this person: empty to the rule.
          }
        }
      }
      out[link] = { ...first, [sub]: second };
    }
    return out;
  };
}
