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

/** A field and how it compares: "Paid by is Card". */
export interface Comparing {
  readonly field: string;
  readonly is: Comparison;
  /** What it is compared with; neither for "is filled in" and "is empty". */
  readonly other?: string;
  readonly value?: string;
}

/** One thing that must be true of a record, as the Builder shows it: a sentence, not a formula. */
export interface Check extends Comparing {
  /** It is asked only of records where all of these hold; of every record without any. */
  readonly when?: readonly Comparing[];
  /** Other records may not break it either: a sale may not take the stock of its product below nothing. */
  readonly always?: boolean;
  /** What people are told when it is not so. */
  readonly message: string;
}

/** As many conditions as a sentence can still be read with. */
export const MOST_CONDITIONS = 5;

const SIGNS: Partial<Record<Comparison, string>> = { is: '=', isNot: '<>', more: '>', atLeast: '>=', less: '<', atMost: '<=' };
const ORDERED: ReadonlySet<string> = new Set(['number', 'money', 'date']);

type Fields = readonly Pick<FieldProps, 'key' | 'label' | 'type' | 'options'>[];
type Field = Fields[number];

/** What the engine compares a field as. A date-time is compared by its day, where the workspace is. */
const kindOf = (f: Pick<FieldProps, 'type'>): unknown => (f.type === 'datetime' ? 'date' : FIELD_ENGINE_TYPE[f.type]);
const nameOf = (f: Pick<FieldProps, 'key' | 'type'>): string => (f.type === 'datetime' ? `${f.key}Day` : f.key);

export const canCheck = (f: Pick<FieldProps, 'type'>): boolean => typeof kindOf(f) === 'string';

export function comparisonsFor(f: Pick<FieldProps, 'type'>): Comparison[] {
  const kind = kindOf(f);
  if (kind === 'bool') return ['is'];
  if (typeof kind === 'string' && ORDERED.has(kind)) return ['filled', 'empty', 'is', 'isNot', 'more', 'atLeast', 'less', 'atMost'];
  return f.type === 'relation' || f.type === 'person' ? ['filled', 'empty'] : ['filled', 'empty', 'is', 'isNot'];
}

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

/** How a comparison takes an empty field: as another check's business, as not good enough, or as not being the value. */
type Blank = 'passes' | 'fails' | 'differs';

/** A comparison in the platform's formula language, or undefined while it is unfinished. */
function comparingFormula(c: Comparing, fields: Fields, empty: Blank): string | undefined {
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
  const no = kindOf(f) === 'bool' && c.value === 'false';
  const strict = empty === 'differs' ? c.is !== 'isNot' && !no : empty === 'fails' || kindOf(f) === 'bool';
  return strict ? `${blank.map((b) => `NOT ${b}`).join(' AND ')} AND ${compared}` : `${blank.join(' OR ')} OR ${compared}`;
}

/**
 * A check with what it depends on. On save an empty field is another check's business; before a stage, empty
 * is not good enough, nor is it a yes.
 */
function formulaOf(c: Check, fields: Fields, strict: boolean): string | undefined {
  const must = comparingFormula(c, fields, strict ? 'fails' : 'passes');
  if (c.when === undefined || c.when.length === 0) return must;
  const conditions = c.when.map((w) => comparingFormula(w, fields, 'differs'));
  if (must === undefined || conditions.includes(undefined)) return undefined;
  return `IF(${conditions.map((w) => `(${String(w)})`).join(' AND ')}, (${must}), true)`;
}

/** What is still missing from a check, or undefined when it can be saved. */
export function unfinished(c: Check, fields: Fields): string | undefined {
  const all = [c, ...(c.when ?? [])];
  if (all.some((x) => !fields.some((f) => f.key === x.field))) return 'Choose a field';
  if (all.some((x) => comparingFormula(x, fields, 'passes') === undefined)) return 'Say what it is compared with';
  return c.message.trim() === '' ? 'Say what people are told' : undefined;
}

/** "Paid by is Card", or with `must` "Paid by must be Card". */
function comparingText(c: Comparing, fields: Fields, must: boolean): string {
  const f = fields.find((x) => x.key === c.field);
  if (!f) return '';
  const words = (kindOf(f) === 'date' ? DATE_WORDS[c.is] : undefined) ?? COMPARISONS[c.is];
  const said = must ? words.replace(/^is/, 'must be').replace('must be not', 'must not be') : words;
  if (c.is === 'filled' || c.is === 'empty') return `${f.label} ${said}`;
  if (kindOf(f) === 'bool') return `${f.label} ${must ? 'must be' : 'is'} ${c.value === 'false' ? 'no' : 'yes'}`;
  const other = c.other === undefined ? undefined : fields.find((x) => x.key === c.other)?.label;
  const value = f.options?.find((o) => o.id === c.value)?.label ?? c.value ?? '';
  return `${f.label} ${said} ${other ?? value}`;
}

/** "Departs must be after Arrives", "Code must be filled in when Paid by is Card": what a check says when nobody wrote it another way. */
export function checkText(c: Check, fields: Fields): string {
  const when = (c.when ?? []).map((w) => comparingText(w, fields, false)).join(' and ');
  const text = comparingText(c, fields, true);
  return when === '' ? text : `${text} when ${when}`;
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
  const used = fields.filter(
    (f) => canCheck(f) && checks.some((c) => [c, ...(c.when ?? [])].some((x) => x.field === f.key || x.other === f.key)),
  );
  const days = used.filter((f) => f.type === 'datetime');
  const always = checks.flatMap((c, n) => (c.always === true && o.on === 'save' ? [`check${String(n + 1)}`] : []));
  return {
    name: o.name,
    object: o.object,
    purpose: 'validation',
    on: o.on,
    ...(days.length > 0 ? { days: Object.fromEntries(days.map((f) => [nameOf(f), f.key])) } : {}),
    ...(always.length > 0 ? { alwaysHold: always } : {}),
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

/** How far a value is along its scale, for comparisons that have a direction; undefined for one that is empty or has no scale. */
function reach(f: Field | undefined, v: unknown): number | undefined {
  const kind = f && kindOf(f);
  const plain = kind === 'money' && typeof v === 'object' && v !== null && 'amount' in v ? v.amount : v;
  if ((typeof plain !== 'string' && typeof plain !== 'number') || plain === '') return undefined;
  const n = kind === 'date' ? Date.parse(String(plain)) : kind === 'number' || kind === 'money' ? Number(plain) : NaN;
  return Number.isNaN(n) ? undefined : n;
}

/** Whether a record that does not pass a check went further from passing it, such as stock that is short and is sold again. */
export function furtherOff(
  c: Check,
  fields: Fields,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): boolean {
  const over = c.is === 'more' || c.is === 'atLeast';
  if (!over && c.is !== 'less' && c.is !== 'atMost') return false;
  const f = fields.find((x) => x.key === c.field);
  const o = c.other === undefined ? undefined : fields.find((x) => x.key === c.other);
  const ahead = (values: Readonly<Record<string, unknown>>): number | undefined => {
    const mine = reach(f, values[c.field]);
    const theirs = o ? reach(o, values[o.key]) : 0;
    return mine === undefined || theirs === undefined ? undefined : mine - theirs;
  };
  const [was, is] = [ahead(before), ahead(after)];
  return was !== undefined && is !== undefined && (over ? is < was : is > was);
}

const NAME = '([a-z][a-zA-Z0-9]*)';
const FILLED = new RegExp(`^NOT ISBLANK\\(${NAME}\\)$`);
const EMPTY = new RegExp(`^ISBLANK\\(${NAME}\\)$`);
const COMPARED = new RegExp(`(?:OR|AND) (?:AMOUNT\\(${NAME}\\)|${NAME}) (=|<>|>=|<=|>|<) (.+)$`);

/** The parts of "(…) AND (…)", or undefined when it is not all in parentheses. */
function groups(text: string): string[] | undefined {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  let quote = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') quote = !quote;
    if (quote) continue;
    if (c === '(') {
      if (depth === 0) from = i + 1;
      depth += 1;
    } else if (c === ')') {
      depth -= 1;
      if (depth === 0) out.push(text.slice(from, i));
    }
  }
  return out.length > 0 && out.map((g) => `(${g})`).join(' AND ') === text ? out : undefined;
}

/** What a check asks and what it depends on, taken apart again. */
function apart(formula: string): { readonly must: string; readonly when: readonly string[] } | undefined {
  const [start, middle, end] = ['IF(', '), (', '), true)'];
  if (!formula.startsWith(start) || !formula.endsWith(end)) return { must: formula, when: [] };
  for (let at = formula.indexOf(middle); at >= 0; at = formula.indexOf(middle, at + 1)) {
    const when = groups(formula.slice(start.length, at + 1));
    if (when) return { must: formula.slice(at + middle.length, -end.length), when };
  }
  return undefined;
}

/** The checks of a model as sentences, or undefined when it says more than the Builder can show. */
export function readChecks(model: unknown, fields: Fields): Check[] | undefined {
  const parsed = modelPropsSchema.safeParse(model);
  if (!parsed.success) return undefined;
  const { purpose, on, elements, aggregates, settings, rates, emptyIsZero, alwaysHold = [], object, name } = parsed.data;
  if (purpose !== 'validation' || (on !== 'save' && on !== 'transition') || aggregates || settings || rates || emptyIsZero)
    return undefined;
  const fieldOf = (n: string | undefined): Field | undefined => fields.find((f) => nameOf(f) === n);
  const comparing = (formula: string): Comparing | undefined => {
    const filled = fieldOf(FILLED.exec(formula)?.[1]);
    if (filled) return { field: filled.key, is: 'filled' };
    const empty = fieldOf(EMPTY.exec(formula)?.[1]);
    if (empty) return { field: empty.key, is: 'empty' };
    const m = COMPARED.exec(formula);
    const f = fieldOf(m?.[1] ?? m?.[2]);
    const is = (Object.keys(SIGNS) as Comparison[]).find((k) => SIGNS[k] === m?.[3]);
    const right = m?.[4];
    if (!f || is === undefined || right === undefined) return undefined;
    const other = fieldOf(/^AMOUNT\((.+)\)$/.exec(right)?.[1] ?? right);
    if (other) return { field: f.key, is, other: other.key };
    const [, y, mo, d] = /^DATE\((\d+), (\d+), (\d+)\)$/.exec(right) ?? [];
    const value = y !== undefined ? `${y}-${(mo ?? '').padStart(2, '0')}-${(d ?? '').padStart(2, '0')}` : right.replace(/^"(.*)"$/, '$1');
    return { field: f.key, is, value };
  };
  const checks = elements
    .filter((e) => e.kind !== 'input')
    .map((e): Check | undefined => {
      const formula = e['formula'];
      const message = e['message'];
      if (e.kind !== 'check' || typeof formula !== 'string' || typeof message !== 'string') return undefined;
      const read = apart(formula);
      const must = read && comparing(read.must);
      const when = (read?.when ?? []).map(comparing).filter((w) => w !== undefined);
      if (!read || !must || when.length !== read.when.length) return undefined;
      return { ...must, ...(when.length > 0 ? { when } : {}), ...(alwaysHold.includes(e.id) ? { always: true } : {}), message };
    });
  const all = checks.filter((c) => c !== undefined);
  if (all.length !== checks.length || all.length === 0) return undefined;
  // Only what it writes itself is shown as sentences: anything else would be changed by saving it.
  const again = checksModel(all, { object: object ?? '', name, on }, fields);
  const said = (m: Pick<ModelProps, 'elements'>): string =>
    JSON.stringify(m.elements.filter((e) => e.kind === 'check').map((e) => [e['formula'], e['message']]));
  return said(again) === said(parsed.data) ? all : undefined;
}
