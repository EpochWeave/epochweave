import { FIELD_ENGINE_TYPE, type FieldProps } from './metadata/objects';
import { modelPropsSchema, type ModelProps } from './metadata/models';

/** What a field must be, compared with a value, or with another field of the record. */
export const COMPARISONS = {
  filled: 'is filled in',
  empty: 'is empty',
  is: 'is',
  isNot: 'is not',
  more: 'is more than',
  atLeast: 'is at least',
  less: 'is less than',
  atMost: 'is at most',
} as const;
export type Comparison = keyof typeof COMPARISONS;

/** How the comparisons read for dates. */
export const DATE_WORDS: Partial<Record<Comparison, string>> = {
  more: 'is after',
  atLeast: 'is on or after',
  less: 'is before',
  atMost: 'is on or before',
};

/** One thing that must be true of a record, as the Builder shows it: a sentence, not a formula. */
export interface Check {
  readonly field: string;
  readonly is: Comparison;
  /** What it is compared with; neither for "is filled in" and "is empty". */
  readonly other?: string;
  readonly value?: string;
  /** What people are told when it is not so. */
  readonly message: string;
}

const SIGNS: Partial<Record<Comparison, string>> = { is: '=', isNot: '<>', more: '>', atLeast: '>=', less: '<', atMost: '<=' };
const ORDERED: ReadonlySet<string> = new Set(['number', 'money', 'date']);

type Fields = readonly Pick<FieldProps, 'key' | 'label' | 'type' | 'options'>[];
type Field = Fields[number];

/** What the engine compares a field as. A date-time is compared by its day, where the workspace is. */
const kindOf = (f: Pick<FieldProps, 'type'>): unknown => (f.type === 'datetime' ? 'date' : FIELD_ENGINE_TYPE[f.type]);
const nameOf = (f: Pick<FieldProps, 'key' | 'type'>): string => (f.type === 'datetime' ? `${f.key}Day` : f.key);

/** Fields a check can be about. */
export const canCheck = (f: Pick<FieldProps, 'type'>): boolean => typeof kindOf(f) === 'string';

/** The comparisons that make sense for a field. */
export function comparisonsFor(f: Pick<FieldProps, 'type'>): Comparison[] {
  const kind = kindOf(f);
  if (kind === 'bool') return ['is'];
  if (typeof kind === 'string' && ORDERED.has(kind)) return ['filled', 'empty', 'is', 'isNot', 'more', 'atLeast', 'less', 'atMost'];
  return f.type === 'relation' || f.type === 'person' ? ['filled', 'empty'] : ['filled', 'empty', 'is', 'isNot'];
}

/** Other fields that a field can be compared with. */
export const comparable = (f: Field, fields: Fields): Field[] =>
  fields.filter((x) => x.key !== f.key && kindOf(x) === kindOf(f) && kindOf(f) !== 'bool' && x.type !== 'relation' && x.type !== 'person');

const quoted = (s: string): string => `"${s.replace(/["\\]/g, '')}"`;

function literal(f: Field, value: string): string | undefined {
  const kind = kindOf(f);
  if (kind === 'number' || kind === 'money') return /^-?\d+(\.\d+)?$/.test(value.trim()) ? value.trim() : undefined;
  if (kind === 'date') {
    const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) ?? [];
    return y === undefined ? undefined : `DATE(${y}, ${String(Number(m))}, ${String(Number(d))})`;
  }
  if (kind === 'bool') return value === 'false' ? 'false' : 'true';
  return value === '' ? undefined : quoted(value);
}

/** A check in the platform's formula language, or undefined while it is unfinished. */
function formulaOf(c: Check, fields: Fields, strict: boolean): string | undefined {
  const f = fields.find((x) => x.key === c.field);
  if (!f) return undefined;
  const name = nameOf(f);
  if (c.is === 'filled') return `NOT ISBLANK(${name})`;
  if (c.is === 'empty') return `ISBLANK(${name})`;
  const sign = SIGNS[c.is];
  const o = c.other === undefined ? undefined : fields.find((x) => x.key === c.other);
  const amount = (x: Field): string => (kindOf(x) === 'money' ? `AMOUNT(${nameOf(x)})` : nameOf(x));
  const right = o ? amount(o) : literal(f, c.value ?? '');
  if (sign === undefined || right === undefined) return undefined;
  const blank = [f, ...(o ? [o] : [])].map((x) => `ISBLANK(${nameOf(x)})`);
  const compared = `${amount(f)} ${sign} ${right}`;
  // On save an empty field is another check's business. Before a stage, empty is not good enough; nor is it a yes.
  return strict || kindOf(f) === 'bool'
    ? `${blank.map((b) => `NOT ${b}`).join(' AND ')} AND ${compared}`
    : `${blank.join(' OR ')} OR ${compared}`;
}

/** What is still missing from a check, or undefined when it can be saved. */
export function unfinished(c: Check, fields: Fields): string | undefined {
  if (!fields.some((f) => f.key === c.field)) return 'Choose a field';
  if (formulaOf(c, fields, false) === undefined) return 'Say what it is compared with';
  return c.message.trim() === '' ? 'Say what people are told' : undefined;
}

/** "Departs is after Arrives": what a check says when nobody wrote it another way. */
export function checkText(c: Check, fields: Fields): string {
  const f = fields.find((x) => x.key === c.field);
  if (!f) return '';
  const words = (kindOf(f) === 'date' ? DATE_WORDS[c.is] : undefined) ?? COMPARISONS[c.is];
  const must = words.replace(/^is/, 'must be').replace('must be not', 'must not be');
  if (c.is === 'filled' || c.is === 'empty') return `${f.label} ${must}`;
  if (kindOf(f) === 'bool') return `${f.label} must be ${c.value === 'false' ? 'no' : 'yes'}`;
  const other = c.other === undefined ? undefined : fields.find((x) => x.key === c.other)?.label;
  const value = f.options?.find((o) => o.id === c.value)?.label ?? c.value ?? '';
  return `${f.label} ${must} ${other ?? value}`;
}

/**
 * The validation model of some checks of an object: `save` runs them whenever a record is saved, `transition`
 * before it moves to a stage (a flow's guard).
 */
export function checksModel(
  checks: readonly Check[],
  o: { readonly object: string; readonly name: string; readonly on: 'save' | 'transition' },
  fields: Fields,
): ModelProps {
  const formulas = checks.map((c) => formulaOf(c, fields, o.on === 'transition') ?? 'true');
  const used = fields.filter((f) => canCheck(f) && checks.some((c) => c.field === f.key || c.other === f.key));
  const days = used.filter((f) => f.type === 'datetime');
  return {
    name: o.name,
    object: o.object,
    purpose: 'validation',
    on: o.on,
    ...(days.length > 0 ? { days: Object.fromEntries(days.map((f) => [nameOf(f), f.key])) } : {}),
    elements: [
      ...used.map((f) => ({ id: nameOf(f), kind: 'input' as const, name: nameOf(f), type: kindOf(f) })),
      ...checks.map((c, n) => ({
        id: `check${String(n + 1)}`,
        kind: 'check' as const,
        name: `check${String(n + 1)}`,
        formula: formulas[n],
        message: c.message.trim(),
      })),
    ],
  };
}

const NAME = '([a-z][a-zA-Z0-9]*)';
const FILLED = new RegExp(`^NOT ISBLANK\\(${NAME}\\)$`);
const EMPTY = new RegExp(`^ISBLANK\\(${NAME}\\)$`);
const COMPARED = new RegExp(`(?:OR|AND) (?:AMOUNT\\(${NAME}\\)|${NAME}) (=|<>|>=|<=|>|<) (.+)$`);

/** The checks of a model as sentences, or undefined when it says more than the Builder can show. */
export function readChecks(model: unknown, fields: Fields): Check[] | undefined {
  const parsed = modelPropsSchema.safeParse(model);
  if (!parsed.success) return undefined;
  const { purpose, on, elements, aggregates, settings, rates, emptyIsZero, object, name } = parsed.data;
  if (purpose !== 'validation' || (on !== 'save' && on !== 'transition') || aggregates || settings || rates || emptyIsZero)
    return undefined;
  const fieldOf = (n: string | undefined): Field | undefined => fields.find((f) => nameOf(f) === n);
  const checks = elements
    .filter((e) => e.kind !== 'input')
    .map((e): Check | undefined => {
      const formula = e['formula'];
      const message = e['message'];
      if (e.kind !== 'check' || typeof formula !== 'string' || typeof message !== 'string') return undefined;
      const filled = fieldOf(FILLED.exec(formula)?.[1]);
      if (filled) return { field: filled.key, is: 'filled', message };
      const empty = fieldOf(EMPTY.exec(formula)?.[1]);
      if (empty) return { field: empty.key, is: 'empty', message };
      const m = COMPARED.exec(formula);
      const f = fieldOf(m?.[1] ?? m?.[2]);
      const is = (Object.keys(SIGNS) as Comparison[]).find((k) => SIGNS[k] === m?.[3]);
      const right = m?.[4];
      if (!f || is === undefined || right === undefined) return undefined;
      const other = fieldOf(/^AMOUNT\((.+)\)$/.exec(right)?.[1] ?? right);
      if (other) return { field: f.key, is, other: other.key, message };
      const [, y, mo, d] = /^DATE\((\d+), (\d+), (\d+)\)$/.exec(right) ?? [];
      const value = y !== undefined ? `${y}-${(mo ?? '').padStart(2, '0')}-${(d ?? '').padStart(2, '0')}` : right.replace(/^"(.*)"$/, '$1');
      return { field: f.key, is, value, message };
    });
  const all = checks.filter((c) => c !== undefined);
  if (all.length !== checks.length || all.length === 0) return undefined;
  // Only what it writes itself is shown as sentences: anything else would be changed by saving it.
  const again = checksModel(all, { object: object ?? '', name, on }, fields);
  const said = (m: Pick<ModelProps, 'elements'>): string =>
    JSON.stringify(m.elements.filter((e) => e.kind === 'check').map((e) => [e['formula'], e['message']]));
  return said(again) === said(parsed.data) ? all : undefined;
}
