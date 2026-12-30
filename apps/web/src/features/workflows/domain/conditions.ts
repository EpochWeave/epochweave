import { comparisonsFor, type Comparison, type FieldProps } from '@ew/shared/contracts';
import type { Variable } from './variables';

/**
 * Conditions as sentences: "Total is more than 10,000 and Customer › VIP is yes". They are kept as
 * formulas, which is what runs; a formula that says more than sentences can is shown as it is.
 */
export interface Clause {
  /** The data it is about, as its formula. */
  readonly data: string;
  readonly is: Comparison;
  /** What it is compared with: a value as the field keeps it, or other data. */
  readonly value?: string;
  readonly other?: string;
}

export interface Condition {
  readonly join: 'all' | 'any';
  readonly clauses: readonly Clause[];
}

const SIGNS: Partial<Record<Comparison, string>> = { is: '=', isNot: '<>', more: '>', atLeast: '>=', less: '<', atMost: '<=' };

export type Kind = 'text' | 'number' | 'money' | 'date' | 'bool';

/** What formulas see a field as; undefined for what a sentence cannot compare. */
export function kindOf(f: Pick<FieldProps, 'type'>): Kind | undefined {
  switch (f.type) {
    case 'integer':
    case 'decimal':
      return 'number';
    case 'money':
      return 'money';
    case 'date':
      return 'date';
    case 'boolean':
      return 'bool';
    case 'multiSelect':
    case 'json':
    case 'file':
    case 'image':
      return undefined;
    default:
      return 'text';
  }
}

/** Data that a sentence can be about. */
export const comparableData = (v: Variable): boolean => kindOf(v.field) !== undefined;

/** The comparisons a sentence offers. A moment in time is only there or not; a link or a person can also be a certain one. */
export function comparisonsOf(f: Pick<FieldProps, 'type'>): Comparison[] {
  if (f.type === 'datetime') return ['filled', 'empty'];
  if (f.type === 'relation' || f.type === 'person') return ['is', 'isNot', 'filled', 'empty'];
  return comparisonsFor(f);
}

/** Other data of the same kind, to compare with. */
export const likeIt = (v: Variable, variables: readonly Variable[]): Variable[] =>
  variables.filter((x) => x.path !== v.path && kindOf(x.field) === kindOf(v.field) && x.object === v.object);

const quoted = (s: string): string => `"${s.replace(/[\\"]/g, (c) => `\\${c}`).replace(/\n/g, '\\n')}"`;
const unquoted = (s: string): string => s.slice(1, -1).replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));

const NUMBER = /^-?\d+(\.\d+)?$/;

function literal(kind: Kind, value: string): string | undefined {
  const v = value.trim();
  switch (kind) {
    case 'number':
    case 'money':
      return NUMBER.test(v) ? v : undefined;
    case 'date': {
      const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) ?? [];
      return y === undefined ? undefined : `DATE(${y}, ${String(Number(m))}, ${String(Number(d))})`;
    }
    case 'bool':
      return v === 'false' ? 'FALSE' : 'TRUE';
    case 'text':
      return v === '' ? undefined : quoted(value);
  }
}

/** What stands for what is not chosen yet. The checks refuse it, so an unfinished sentence is never published. */
const MISSING = '?';

export const finished = (c: Clause, kind: Kind | undefined): boolean =>
  kind !== undefined && (c.is === 'filled' || c.is === 'empty' || c.other !== undefined || literal(kind, c.value ?? '') !== undefined);

function clauseFormula(c: Clause, kind: Kind | undefined): string {
  if (kind === undefined) return MISSING;
  if (c.is === 'filled') return `NOT ISBLANK(${c.data})`;
  if (c.is === 'empty') return `ISBLANK(${c.data})`;
  const amount = (path: string): string => (kind === 'money' ? `AMOUNT(${path})` : path);
  const right = c.other !== undefined ? amount(c.other) : (literal(kind, c.value ?? '') ?? MISSING);
  // Nothing is not a certain thing, so "is not" holds for it; every other comparison needs something to compare.
  const negative = c.is === 'isNot' || (kind === 'bool' && c.value === 'false');
  return `${negative ? '' : 'NOT '}ISBLANK(${c.data}) ${negative ? 'OR' : 'AND'} ${amount(c.data)} ${SIGNS[c.is] ?? '='} ${right}`;
}

export function conditionFormula(condition: Condition, variables: readonly Variable[]): string {
  const kind = (c: Clause): Kind | undefined => {
    const v = variables.find((x) => x.path === c.data);
    return v && kindOf(v.field);
  };
  const [first, ...more] = condition.clauses.map((c) => clauseFormula(c, kind(c)));
  if (first === undefined) return '';
  return more.length === 0 ? first : [first, ...more].map((t) => `(${t})`).join(condition.join === 'all' ? ' AND ' : ' OR ');
}

/** The top-level parts of "(…) AND (…)", left as one part when it is not joined that way. */
function parts(formula: string): { join: 'all' | 'any'; parts: string[] } | undefined {
  const out: string[] = [];
  const joins = new Set<string>();
  let depth = 0;
  let from = 0;
  let between = 0;
  for (let i = 0; i < formula.length; i++) {
    const c = formula[i];
    if (c === '"') {
      for (i++; i < formula.length && formula[i] !== '"'; i++) if (formula[i] === '\\') i++;
    } else if (c === '(') {
      if (depth === 0) {
        if (out.length > 0) joins.add(formula.slice(between, i));
        else if (i > 0) return { join: 'all', parts: [formula] };
        from = i + 1;
      }
      depth++;
    } else if (c === ')') {
      depth--;
      if (depth === 0) {
        out.push(formula.slice(from, i));
        between = i + 1;
      }
    }
  }
  const [join] = joins;
  if (joins.size > 1 || depth !== 0 || between !== formula.length || (join !== undefined && join !== ' AND ' && join !== ' OR '))
    return undefined;
  return { join: join === ' OR ' ? 'any' : 'all', parts: out };
}

function readClause(text: string, variables: readonly Variable[]): Clause | undefined {
  // The longest first: "record.customer.name" is not "record.customer" with something after it.
  const byLength = [...variables].filter(comparableData).sort((a, b) => b.path.length - a.path.length);
  for (const v of byLength) {
    if (text === `NOT ISBLANK(${v.path})`) return { data: v.path, is: 'filled' };
    if (text === `ISBLANK(${v.path})`) return { data: v.path, is: 'empty' };
    const kind = kindOf(v.field);
    const left = kind === 'money' ? `AMOUNT(${v.path})` : v.path;
    const start = [`NOT ISBLANK(${v.path}) AND ${left} `, `ISBLANK(${v.path}) OR ${left} `].find((s) => text.startsWith(s));
    if (start === undefined) continue;
    const m = /^(=|<>|>=|<=|>|<) ([\s\S]+)$/.exec(text.slice(start.length));
    const is = (Object.keys(SIGNS) as Comparison[]).find((k) => SIGNS[k] === m?.[1]);
    const right = m?.[2];
    if (is === undefined || right === undefined) continue;
    if (right === MISSING) return { data: v.path, is };
    const other = variables.find((x) => right === (kind === 'money' ? `AMOUNT(${x.path})` : x.path));
    if (other) return { data: v.path, is, other: other.path };
    const [, y, mo, d] = /^DATE\((\d+), (\d+), (\d+)\)$/.exec(right) ?? [];
    if (y !== undefined) return { data: v.path, is, value: `${y}-${(mo ?? '').padStart(2, '0')}-${(d ?? '').padStart(2, '0')}` };
    if (right.startsWith('"')) return { data: v.path, is, value: unquoted(right) };
    return { data: v.path, is, value: kind === 'bool' ? right.toLowerCase() : right };
  }
  return undefined;
}

/** A formula as sentences, or undefined when it says more than they can. */
export function readCondition(formula: string, variables: readonly Variable[]): Condition | undefined {
  if (formula.trim() === '') return { join: 'all', clauses: [] };
  const split = parts(formula);
  const whole = readClause(formula, variables);
  const read = whole
    ? { join: 'all' as const, clauses: [whole] }
    : split && { join: split.join, clauses: split.parts.map((p) => readClause(p, variables)) };
  if (!read) return undefined;
  const clauses = read.clauses.filter((c) => c !== undefined);
  if (clauses.length !== read.clauses.length || clauses.length === 0) return undefined;
  const condition = { join: read.join, clauses };
  // Only what is written the same again is shown as sentences: anything else would be changed by opening it.
  return conditionFormula(condition, variables) === formula ? condition : undefined;
}

/** What is still to be said, for a person to read. */
export function missingIn(formula: string, variables: readonly Variable[]): string | undefined {
  if (formula.trim() === '') return 'Say when';
  const c = readCondition(formula, variables);
  return c?.clauses.some((x) => {
    const v = variables.find((y) => y.path === x.data);
    return !v || !finished(x, kindOf(v.field));
  }) === true
    ? 'Say what it is compared with'
    : undefined;
}
