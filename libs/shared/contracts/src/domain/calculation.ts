import { FIELD_ENGINE_TYPE, modelPropsSchema, type FieldProps, type ModelAggregate, type ModelProps } from './metadata';
import type { EngineType } from './workflow-typing';

/** How many records link to this one, or one of their amounts added up. */
export interface LinkedSum {
  readonly measure: 'count' | 'sum';
  readonly object: string;
  /** The field of those records that links them to this one. */
  readonly via: string;
  /** For a sum: the amount or number added up. */
  readonly field?: string | undefined;
  /** Only records whose field holds one of these values, such as a stage. */
  readonly only?: { readonly field: string; readonly values: readonly string[] } | undefined;
}

/** A calculated field as the Builder shows it (ADR 0048). */
export interface Calculation {
  /** The field that holds the result. */
  readonly field: string;
  readonly formula: string;
  /** Sums and counts, by the name the formula uses. */
  readonly sums: Readonly<Record<string, LinkedSum>>;
  /** An empty field leaves the result empty, or an empty amount or number counts as 0. */
  readonly empty: 'blank' | 'zero';
  /** Keep two decimals. */
  readonly round: boolean;
}

export const calculationId = (object: string, field: string): string => `model:custom.${object.replace('.', '_')}_${field}`;

export const MAX_FORMULA = 2000;
export const MAX_SUMS = 10;

const NAME = /"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?(?=(\s*\()?)/g;

/** The names a formula uses, functions and text left out: "qty", and "order.day" of the record it is part of. */
export function namesIn(formula: string): string[] {
  const names = [...formula.matchAll(NAME)].flatMap((m) => (m[0].startsWith('"') || m[1] !== undefined ? [] : [m[0]]));
  return [...new Set(names)].filter((n) => !KEYWORDS.has(n.toUpperCase()));
}
const KEYWORDS: ReadonlySet<string> = new Set(['AND', 'OR', 'NOT', 'TRUE', 'FALSE', 'NULL', 'IN']);

/** Half up to two decimals. The engine rounds to a multiple, so 0.01 and not 2. */
const ROUNDED = /^ROUND\(([\s\S]*), 0\.01\)$/;
const rounded = (formula: string): string => `ROUND(${formula}, 0.01)`;

/** What the editor writes to leave a result empty when a field it uses is. */
const NOTHING = 'NULL';
const BLANKS = /^ISBLANK\([\w.]+\)( OR ISBLANK\([\w.]+\))*$/;
const leavesEmpty = (exceptions: unknown): boolean => {
  if (exceptions === undefined) return true;
  const [one, ...more] = Array.isArray(exceptions) ? (exceptions as readonly { when?: unknown; then?: unknown }[]) : [];
  return more.length === 0 && one?.then === NOTHING && typeof one.when === 'string' && BLANKS.test(one.when);
};

const engineType = (f: Pick<FieldProps, 'type'>): EngineType | undefined => FIELD_ENGINE_TYPE[f.type] as EngineType | undefined;

/** The type of a sum: a count is a number, a sum is what it adds up. */
const sumType = (s: LinkedSum, fieldsOf: FieldsOf): EngineType =>
  s.measure === 'count' ? 'number' : (engineType(fieldsOf(s.object).find((f) => f.key === s.field) ?? { type: 'decimal' }) ?? 'number');

type FieldsOf = (object: string) => readonly FieldProps[];

/** A field of the record that this one is part of, such as the day of an order in its lines (ADR 0067). */
export interface WholeField {
  readonly link: string;
  readonly field: FieldProps;
}

/** The field that "order.day" names on a record: one of the record it is part of. Other links are not followed. */
export function wholeField(name: string, object: string, fieldsOf: FieldsOf): WholeField | undefined {
  const [link = '', key] = name.split('.');
  const via = key === undefined ? undefined : fieldsOf(object).find((f) => f.key === link && f.type === 'relation' && f.parent === true);
  const field = via?.target === undefined ? undefined : fieldsOf(via.target).find((f) => f.key === key);
  return field && { link, field };
}

/** The model that works a calculated field out. Names the formula uses that do not exist are left for the engine to report. */
export function calculationModel(c: Calculation, object: string, label: string, fieldsOf: FieldsOf): ModelProps {
  const own = new Map(fieldsOf(object).map((f) => [f.key, f]));
  const used = namesIn(c.formula);
  const sums = Object.entries(c.sums).filter(([name]) => used.includes(name));
  const fields = used.flatMap((name) => {
    const f = name in c.sums || name === c.field ? undefined : own.get(name);
    const type = f && engineType(f);
    return f && type !== undefined ? [{ name, type, amount: type === 'number' || type === 'money' }] : [];
  });
  const amounts = fields.filter((f) => f.amount).map((f) => f.name);
  const whole = used.flatMap((name) => {
    const found = wholeField(name, object, fieldsOf);
    const type = found && engineType(found.field);
    return found && type !== undefined ? [{ name, type, link: found.link, key: found.field.key }] : [];
  });
  const links = [...new Set(whole.map((w) => w.link))];
  const others = whole.filter((w) => w.type !== 'bool');
  const dealsWith = (name: string): boolean =>
    new RegExp(`\\b(ISBLANK|COALESCE)\\s*\\(\\s*${name.replace('.', '\\.')}\\b`, 'i').test(c.formula);
  // Nothing stands for an empty day, or for what the whole has not said yet: the result waits for it.
  const awaited = [...fields.filter((f) => f.type === 'date'), ...others].filter((f) => !dealsWith(f.name));
  // A formula that deals with empty values itself is left alone.
  const every = /\b(ISBLANK|COALESCE)\s*\(/i.test(c.formula) ? [] : [...fields.filter((f) => f.type !== 'bool'), ...others];
  const guarded = c.empty === 'zero' ? awaited : every;
  const zeros = [...sums.map(([name]) => name), ...(c.empty === 'zero' ? amounts : [])];
  return {
    name: label,
    object,
    purpose: 'calculation',
    on: 'save',
    outputs: [c.field],
    ...(sums.length > 0 ? { aggregates: Object.fromEntries(sums.map(([name, s]) => [name, aggregate(s)])) } : {}),
    ...(zeros.length > 0 ? { emptyIsZero: zeros } : {}),
    ...(links.length > 0 ? { follows: links } : {}),
    elements: [
      ...fields.map(({ name, type }) => ({ id: name, kind: 'input' as const, name, type })),
      ...links.map((link) => ({
        id: link,
        kind: 'input' as const,
        name: link,
        type: { record: Object.fromEntries(whole.filter((w) => w.link === link).map((w) => [w.key, w.type])) },
      })),
      ...sums.map(([name, s]) => ({ id: name, kind: 'input' as const, name, type: sumType(s, fieldsOf) })),
      {
        id: c.field,
        kind: 'value' as const,
        name: c.field,
        formula: c.round ? rounded(c.formula) : c.formula,
        ...(guarded.length > 0 ? { exceptions: [{ when: guarded.map((f) => `ISBLANK(${f.name})`).join(' OR '), then: NOTHING }] } : {}),
      },
    ],
  };
}

const aggregate = (s: LinkedSum): ModelAggregate => ({
  measure: s.measure,
  object: s.object,
  ...(s.field !== undefined ? { field: s.field } : {}),
  where: [
    { field: s.via, op: 'eq', this: 'id' },
    ...(s.only ? [{ field: s.only.field, op: 'in' as const, value: [...s.only.values] }] : []),
  ],
});

/** A model as the Builder edits it, or undefined when it does more than the editor can show. */
export function readCalculation(model: unknown): Calculation | undefined {
  const parsed = modelPropsSchema.safeParse(model);
  if (!parsed.success) return undefined;
  const { purpose, on, elements, outputs, aggregates = {}, emptyIsZero = [], days, settings, rates } = parsed.data;
  const values = elements.filter((e) => e.kind !== 'input');
  const [value] = values;
  const formula = value?.['formula'];
  if (purpose !== 'calculation' || on !== 'save' || days || settings || rates) return undefined;
  if (values.length !== 1 || value?.kind !== 'value' || typeof formula !== 'string' || outputs?.length !== 1 || outputs[0] !== value.name)
    return undefined;
  if (!leavesEmpty(value['exceptions'])) return undefined;
  const sums: Record<string, LinkedSum> = {};
  for (const [name, a] of Object.entries(aggregates)) {
    const sum = readSum(a);
    if (!sum || !emptyIsZero.includes(name)) return undefined;
    sums[name] = sum;
  }
  const inner = ROUNDED.exec(formula)?.[1];
  return {
    field: value.name,
    formula: inner ?? formula,
    sums,
    empty: emptyIsZero.some((name) => !(name in sums)) ? 'zero' : 'blank',
    round: inner !== undefined,
  };
}

function readSum(a: ModelAggregate): LinkedSum | undefined {
  const [link, only, ...more] = a.where;
  if (link?.op !== 'eq' || link.this !== 'id' || link.field.includes('.') || more.length > 0) return undefined;
  if (only && (only.op !== 'in' || !Array.isArray(only.value) || only.field.includes('.'))) return undefined;
  return {
    measure: a.measure,
    object: a.object,
    via: link.field,
    field: a.field,
    ...(only ? { only: { field: only.field, values: (only.value as readonly unknown[]).map(String) } } : {}),
  };
}

export function resultFieldType(type: unknown): FieldProps['type'] | undefined {
  const types: Readonly<Record<string, FieldProps['type']>> = {
    number: 'decimal',
    money: 'money',
    text: 'text',
    bool: 'boolean',
    date: 'date',
  };
  return typeof type === 'string' ? types[type] : undefined;
}
