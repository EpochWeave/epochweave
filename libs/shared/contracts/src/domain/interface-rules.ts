/**
 * Rules of a screen drawn by an interface (ADR 0051): when something happens, if a value fits, then do
 * something. The page works them out as people press, and the platform works them out again on what it
 * saves, with this same code, so what was shown is what is saved.
 */
import { z } from 'zod';
import { identSchema } from './metadata/names';
import type { FieldType } from './metadata/objects';

/** A record is shown; an item is put in the order; the order is added up; people send. */
export const RULE_EVENTS = ['shown', 'added', 'total', 'sent'] as const;
export type RuleEvent = (typeof RULE_EVENTS)[number];
export const RULE_OPS = ['is', 'isnt', 'min', 'less'] as const;
export type RuleOp = (typeof RULE_OPS)[number];

export const RULE_DOS = ['hide', 'label', 'stop', 'off', 'add', 'set', 'reduce'] as const;
export type RuleDo = (typeof RULE_DOS)[number];

export interface RuleAction {
  readonly on: readonly RuleEvent[];
  readonly takes?: 'words' | 'percent' | 'money' | 'choice';
  /** Kinds of field it changes on the record it is about. */
  readonly field?: readonly FieldType[];
}
export const RULE_ACTIONS: Readonly<Record<RuleDo, RuleAction>> = {
  hide: { on: ['shown'] },
  label: { on: ['shown'], takes: 'words' },
  stop: { on: ['added', 'sent'], takes: 'words' },
  off: { on: ['total'], takes: 'percent' },
  add: { on: ['total'], takes: 'money' },
  set: { on: ['sent'], takes: 'choice', field: ['select'] },
  reduce: { on: ['sent'], field: ['integer', 'decimal'] },
};

export const interfaceRuleSchema = z
  .object({
    id: z.string().min(1).max(40),
    on: z.enum(RULE_EVENTS),
    /**
     * A field of the record, or something about the order: "~quantity" of one item, "~total" before
     * discounts and charges, or an answer such as "~customer".
     */
    if: z
      .object({
        field: z.union([identSchema, z.string().regex(/^~[a-z][a-zA-Z0-9]{0,39}$/)]),
        op: z.enum(RULE_OPS),
        value: z.string().max(200),
      })
      .strict()
      .optional(),
    do: z.enum(RULE_DOS),
    with: z.string().max(200).optional(),
    field: identSchema.optional(),
  })
  .strict();
export type InterfaceRule = z.infer<typeof interfaceRuleSchema>;

export type Facts = Readonly<Record<string, string>>;

/** A value as rules compare it: a choice by its id, money by its amount, nothing as "". */
export function factOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return typeof v === 'object' && v !== null && 'amount' in v && typeof v.amount === 'string' ? v.amount : '';
}

export function rulePasses(r: Pick<InterfaceRule, 'if'>, facts: Facts): boolean {
  if (!r.if) return true;
  const v = facts[r.if.field] ?? '';
  switch (r.if.op) {
    case 'is':
      return v === r.if.value;
    case 'isnt':
      return v !== r.if.value;
    // Nothing is known of an empty field, so it is neither enough nor too little.
    case 'min':
      return v !== '' && Number(v) >= Number(r.if.value);
    case 'less':
      return v !== '' && Number(v) < Number(r.if.value);
  }
}

export const rulesFor = (rules: readonly InterfaceRule[], on: RuleEvent, facts: Facts): InterfaceRule[] =>
  rules.filter((r) => r.on === on && rulePasses(r, facts));

export interface OrderLine {
  readonly id: string;
  readonly name: string;
  readonly quantity: number;
  /** Of one. */
  readonly price: number;
  readonly facts: Facts;
}
export interface OrderExtra {
  readonly label: string;
  /** Negative when it takes something off. */
  readonly amount: number;
}
export interface OrderTotals {
  readonly items: number;
  readonly extras: readonly OrderExtra[];
  readonly total: number;
}

const cents = (n: number): number => Math.round(n * 100);
const ofOrder = (r: InterfaceRule): boolean => !r.if || (r.if.field.startsWith('~') && r.if.field !== '~quantity');

/**
 * Add an order up. A rule about an item changes that item's part; a rule about the order, or about
 * nothing, changes the whole. Each works on the amounts before any other rule. Never below zero.
 */
export function orderTotals(lines: readonly OrderLine[], rules: readonly InterfaceRule[], answers: Facts): OrderTotals {
  const part = (l: OrderLine): number => cents(l.price) * l.quantity;
  const items = lines.reduce((s, l) => s + part(l), 0);
  const extras: OrderExtra[] = [];
  const apply = (r: InterfaceRule, on: number, of: string): void => {
    const n = Number(r.with);
    if (r.do === 'off') extras.push({ label: `${String(n)}% off${of}`, amount: -Math.round((on * n) / 100) / 100 });
    if (r.do === 'add') extras.push({ label: `Charge${of}`, amount: cents(n) / 100 });
  };
  if (lines.length > 0)
    for (const r of rules) {
      if (r.on !== 'total') continue;
      if (ofOrder(r)) {
        if (rulePasses(r, { ...answers, '~total': String(items / 100) }))
          apply(r, items, r.if && r.if.field !== '~total' && r.if.op === 'is' ? `, ${r.if.value}` : '');
      } else
        for (const l of lines)
          if (rulePasses(r, { ...l.facts, ...answers, '~quantity': String(l.quantity) })) apply(r, part(l), ` ${l.name}`);
    }
  const total = items + extras.reduce((s, e) => s + cents(e.amount), 0);
  return { items: items / 100, extras, total: Math.max(0, total) / 100 };
}

/**
 * Why an item cannot be in the order in this quantity, if a rule stops it. `counts` is the field that
 * says how many are left: the last one asked for must still be there.
 */
export function stopsLine(rules: readonly InterfaceRule[], facts: Facts, quantity: number, counts: string | undefined): string | undefined {
  const held = counts !== undefined ? facts[counts] : undefined;
  const now = {
    ...facts,
    '~quantity': String(quantity),
    ...(counts !== undefined && held !== undefined && held !== '' ? { [counts]: String(Number(held) - (quantity - 1)) } : {}),
  };
  return rulesFor(rules, 'added', now).find((r) => r.do === 'stop')?.with;
}
