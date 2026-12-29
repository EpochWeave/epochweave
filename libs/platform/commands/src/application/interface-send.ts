import type { ObjectModel, RecordJson, RecordRepository } from '@ew/platform/data';
import {
  countsField,
  factOf,
  interfaceUseSchema,
  orderTotals,
  rulesFor,
  sendWords,
  stopsLine,
  type FieldProps,
  type InterfaceManifest,
  type InterfaceUse,
  type LinePart,
  type OrderExtra,
  type OrderLine,
} from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import type { CommandContext } from '../domain/command';
import type { MetadataPipeline } from './commands/ports';
import type { InterfacesPort } from './commands/interfaces';
import type { RecordRulesPort } from './commands/records';

export interface InterfaceSendDeps {
  readonly interfaces: InterfacesPort;
  readonly pipeline: Pick<MetadataPipeline, 'resolved'>;
  readonly models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  readonly repo: Pick<RecordRepository, 'hold' | 'list'>;
  readonly execute: (ctx: CommandContext, command: string, input: unknown) => Promise<unknown>;
  readonly together: NonNullable<RecordRulesPort['together']>;
  readonly currency: (tenantId: string) => Promise<string>;
}
export interface InterfaceSent {
  readonly screen: string;
  readonly id: string;
  readonly values: Readonly<Record<string, string>>;
  readonly lines: readonly { readonly id: string; readonly quantity: number }[];
  readonly total?: number | undefined;
}
export interface InterfaceSaved {
  readonly object: string;
  readonly id: string;
  readonly total: number;
  readonly extras: readonly OrderExtra[];
}

const refuse = (message: string): never => {
  throw new DomainError('VALIDATION_FAILED', message);
};

/**
 * Save what people sent from an interface (ADR 0051). The page is not trusted: prices, rules and the
 * total are worked out here from the records themselves, which are held until all of it is saved. The
 * order, its lines and the records the rules change are saved together or not at all, each with the
 * rights of the person.
 */
export async function sendFromInterface(
  deps: InterfaceSendDeps,
  ctx: CommandContext,
  i: InterfaceSent,
  /** The match to go by, for a page that was published with one; else the screen's own. */
  published?: InterfaceUse,
): Promise<InterfaceSaved> {
  const use = published ?? (await matchOf(deps, ctx.tenantId, i.screen));
  const { manifest: m } = await deps.interfaces.load(use.key, use.version);
  const { saves } = use;
  if (!m.sends || !saves) return refuse('Nobody has chosen where this is kept yet.');
  const models = await deps.models(ctx.tenantId);
  const model = (object: string): ObjectModel => {
    const found = models.get(object);
    if (!found) throw new DomainError('NOT_FOUND', `This workspace has no object "${object}"`);
    return found;
  };
  const about = model(use.object);
  const into = model(saves.object);
  const base = await deps.currency(ctx.tenantId);
  const typed = answersOf(m, use, i.values);
  const rowKey = Object.entries(m.sends.fields).find(([, f]) => f.type === 'row')?.[0];
  const picked = rowKey === undefined ? undefined : i.values[rowKey];
  const asked = m.sends.order ? i.lines : picked === undefined ? [] : [{ id: picked, quantity: 1 }];
  if (m.sends.order && asked.length === 0) return refuse('There is nothing in the order.');
  if (new Set(asked.map((l) => l.id)).size !== asked.length) return refuse('An item is in the order twice.');

  return deps.together(ctx, async () => {
    // In one order everywhere, so that two people at two tills never wait for each other.
    const held = new Map<string, RecordJson>();
    for (const id of asked.map((l) => l.id).sort()) {
      const r = await deps.repo.hold({ tenantId: ctx.tenantId, actor: ctx.actor }, about, id);
      if (!r) return refuse('Something in it is not there any more. Open the page again.');
      await ctx.access.assertRecord(use.object, r, 'read');
      // What the page does not show cannot be asked for either.
      if (rulesFor(use.rules, 'shown', factsIn(about, r)).some((x) => x.do === 'hide'))
        return refuse('That is not on offer any more. Open the page again.');
      held.set(id, r);
    }
    const rows = asked.flatMap((l) => {
      const r = held.get(l.id);
      return r ? [{ record: r, quantity: l.quantity, line: lineOf(m, use, about, r, l.quantity) }] : [];
    });

    const counts = countsField(m, use);
    for (const { line } of rows) {
      const said = stopsLine(use.rules, line.facts, line.quantity, counts);
      if (said !== undefined) return refuse(`${line.name}: ${said}`);
    }
    const answers = Object.fromEntries(Object.entries(typed).map(([k, v]) => [`~${k}`, v]));
    const totals = orderTotals(m.sends?.order ? rows.map((r) => r.line) : [], use.rules, answers);
    if (i.total !== undefined && Math.abs(i.total - totals.total) >= 0.005)
      return refuse('A price or a rule changed while this was open. Check the order and send it again.');
    const facts = { ...answers, '~total': String(totals.total) };
    for (const { line } of rows) {
      const said = rulesFor(use.rules, 'sent', { ...line.facts, ...facts }).find((r) => r.do === 'stop')?.with;
      if (said !== undefined) return refuse(said);
    }

    const values: Record<string, unknown> = {};
    const once: { field: string; op: 'eq'; value: unknown }[] = [];
    for (const [k, key] of Object.entries(saves.fields)) {
      const sent = m.sends?.fields[k];
      const f = fieldOf(into, key);
      if (!sent || !f) continue;
      const [first] = rows;
      const v =
        sent.type === 'total'
          ? amountIn(f, totals.total, base)
          : sent.type === 'items'
            ? rows.map((r) => `${String(r.quantity)} ${r.line.name}`).join(', ')
            : sent.type === 'row'
              ? first && (f.type === 'relation' ? first.record.id : first.line.name)
              : f.type === 'select'
                ? f.options?.find((o) => o.label === typed[k])?.id
                : typed[k];
      if (v === undefined || v === '') continue;
      values[key] = v;
      if (m.sends?.once?.includes(k)) once.push({ field: key, op: 'eq', value: v });
    }
    // Only when all that makes it one of a kind is kept can anyone tell that it is taken. The held
    // record makes two people asking for the same one wait for each other.
    if (m.sends?.once && once.length === m.sends.once.length) {
      const found = await deps.repo.list({ tenantId: ctx.tenantId, actor: ctx.actor }, into, { filter: once, limit: 1 });
      if (found.records.length > 0) throw new DomainError('CONFLICT', 'Someone just took that one. Pick another.');
    }
    await deps.execute(ctx, 'records.create', { object: saves.object, id: i.id, values });

    if (saves.lines && m.sends?.order) {
      const { object, parent, fields: parts } = saves.lines;
      const to = model(object);
      for (const { record, line } of rows) {
        const kept: Record<string, unknown> = { [parent]: i.id };
        const put = (part: LinePart, v: (f: FieldProps) => unknown): void => {
          const f = fieldOf(to, parts[part]);
          if (f) kept[f.key] = v(f);
        };
        put('item', (f) => (f.type === 'relation' ? record.id : line.name));
        put('quantity', (f) => (f.type === 'integer' ? line.quantity : String(line.quantity)));
        put('price', (f) => amountIn(f, line.price, base));
        put('amount', (f) => amountIn(f, (Math.round(line.price * 100) * line.quantity) / 100, base));
        await deps.execute(ctx, 'records.create', { object, values: kept });
      }
    }
    for (const { record, line } of rows) {
      const changes: Record<string, unknown> = {};
      for (const r of rulesFor(use.rules, 'sent', { ...line.facts, ...facts })) {
        const f = fieldOf(about, r.field);
        if (r.do === 'set' && f) changes[f.key] = r.with;
        if (r.do === 'reduce' && f) {
          const now = line.facts[f.key] ?? '';
          const left = Math.round((Number(now) - line.quantity) * 1e6) / 1e6;
          if (now === '' || left < 0) return refuse(`${line.name}: only ${now === '' ? '0' : now} left.`);
          changes[f.key] = f.type === 'integer' ? left : String(left);
        }
      }
      if (Object.keys(changes).length > 0)
        await deps.execute(ctx, 'records.update', { object: use.object, id: record.id, version: record.version, values: changes });
    }
    return { object: saves.object, id: i.id, total: totals.total, extras: totals.extras };
  });
}

async function matchOf(deps: InterfaceSendDeps, tenantId: string, screen: string): Promise<InterfaceUse> {
  const { components } = await deps.pipeline.resolved(tenantId);
  const parsed = interfaceUseSchema.safeParse(components.find((c) => c.id === screen && c.type === 'screen')?.props['interface']);
  if (!parsed.success) throw new DomainError('NOT_FOUND', 'This workspace has no such screen');
  return parsed.data;
}

const fieldOf = (m: ObjectModel, key: string | undefined): FieldProps | undefined => m.fields.find((f) => f.key === key);

const amountIn = (f: FieldProps, n: number, base: string): unknown =>
  f.type === 'money' ? { amount: n.toFixed(2), currency: f.currency ?? base } : n.toFixed(2);

/** What people typed or picked. Only what the interface says it sends, and only words it offers. */
function answersOf(m: InterfaceManifest, use: InterfaceUse, sent: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sent)) {
    const f = m.sends?.fields[k];
    if (!f || f.type === 'total' || f.type === 'items') return refuse(`${m.name} does not send "${k}"`);
    if (f.type === 'row') continue;
    const words = sendWords(m, use, k);
    if (f.from !== undefined && !words.includes(v)) return refuse(`"${v}" is not a choice for ${f.label.toLowerCase()}`);
    out[k] = v.trim();
  }
  return out;
}

const factsIn = (m: ObjectModel, r: RecordJson): Record<string, string> =>
  Object.fromEntries(m.fields.map((f) => [f.key, factOf(r.values[f.key])]));

function lineOf(m: InterfaceManifest, use: InterfaceUse, about: ObjectModel, r: RecordJson, quantity: number): OrderLine {
  const facts = factsIn(about, r);
  const nameKey = Object.entries(m.needs).find(([, n]) => n.type === 'text')?.[0];
  const name = facts[use.fields[nameKey ?? '']?.field ?? about.object.titleField ?? ''] ?? '';
  const priceKey = m.sends?.order ? use.fields[m.sends.order.price]?.field : undefined;
  const price = Number(facts[priceKey ?? ''] ?? '');
  if (m.sends?.order && ((facts[priceKey ?? ''] ?? '') === '' || !Number.isFinite(price) || price < 0))
    return refuse(`${name} has no price yet.`);
  return { id: r.id, name: name === '' ? 'Untitled' : name, quantity, price, facts };
}
