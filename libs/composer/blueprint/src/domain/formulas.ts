/** The kinds of value that decide how a formula has to be written; anything else is left to the engine. */
export type FormulaKind = 'money' | 'number' | 'date' | 'other';

interface Part {
  readonly text: string;
  readonly kind: FormulaKind;
  /** A plain number written in the formula. */
  readonly literal?: true;
  /** An amount it is made of, whose currency a plain number beside it takes. */
  readonly amount?: string;
  /** The dates it reads. */
  readonly dates?: readonly string[];
}

const TOKEN = /\s*(?:("(?:[^"]|"")*")|(\d+(?:\.\d+)?)|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/&=<>(),]))/y;
const COMPARISONS = new Set(['=', '<>', '<', '<=', '>', '>=']);
const ORDERS = new Set(['<', '<=', '>', '>=']);
const SAME_KIND = new Set(['MAX', 'MIN', 'COALESCE']);
const NUMBERS = new Set(['DAYS', 'YEAR', 'MONTH', 'DAY', 'COUNT', 'AMOUNT']);
const DATES = new Set(['DATE', 'ADDDAYS', 'EDATE', 'EOMONTH']);
const MOST_DECIMALS = 6;

class NotUnderstood extends Error {}

/** What a function gives: a kind of its own, or that of the values it chooses from. */
function kindOfCall(f: string, args: readonly Part[], alike: readonly Part[]): FormulaKind {
  if (f === 'MONEY') return 'money';
  if (NUMBERS.has(f)) return 'number';
  if (DATES.has(f)) return 'date';
  const from = f === 'ABS' ? args.slice(0, 1) : alike;
  return from.find((a) => a.kind === 'money')?.kind ?? from.find((a) => a.kind !== 'other')?.kind ?? 'other';
}

function tokens(formula: string): string[] {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  while (formula.slice(TOKEN.lastIndex).trim() !== '') {
    const m = TOKEN.exec(formula);
    if (!m) throw new NotUnderstood();
    out.push(m[0].trim());
  }
  return out;
}

/**
 * A formula as people write it, in the engine's stricter terms: a plain number beside an amount is an amount in
 * its currency, ROUND takes decimals, and days are added to and counted between dates. The result is of the
 * kind the field holds. What cannot be read is left as it is, for the engine to say what is wrong.
 * With `emptyDates`, a day that is not known yet is neither before nor after another: "late" is false
 * until something has come back.
 */
export function engineFormula(
  formula: string,
  kinds: ReadonlyMap<string, FormulaKind>,
  result: { readonly kind: FormulaKind; readonly currency?: string | undefined; readonly emptyDates?: boolean },
): string {
  let left: string[];
  try {
    left = tokens(formula);
  } catch {
    return formula;
  }
  let at = 0;
  const peek = (): string => left[at] ?? '';
  const take = (wanted?: string): string => {
    const t = peek();
    if (t === '' || (wanted !== undefined && t !== wanted)) throw new NotUnderstood();
    at += 1;
    return t;
  };
  const word = (): string => peek().toUpperCase();

  /** A plain number becomes an amount where the other side is one. */
  const beside = (p: Part, { kind, amount }: Part): Part => {
    if (!p.literal || kind !== 'money') return p;
    if (result.currency !== undefined) return { text: `MONEY(${p.text}, "${result.currency}")`, kind };
    if (amount === undefined) return p;
    // Nothing added up has no currency yet: nothing of the same amount is right whatever it is in.
    return { text: Number(p.text) === 0 ? `(${amount} - ${amount})` : `MONEY(${p.text}, CURRENCY(${amount}))`, kind };
  };
  const amountOf = (...parts: readonly Part[]): { amount?: string } => {
    const amount = parts.find((p) => p.amount !== undefined)?.amount;
    return amount === undefined ? {} : { amount };
  };

  const datesOf = (...parts: readonly Part[]): { dates?: readonly string[] } => {
    const dates = [...new Set(parts.flatMap((p) => p.dates ?? []))];
    return dates.length === 0 ? {} : { dates };
  };

  const call = (name: string): Part => {
    take('(');
    const args: Part[] = [];
    while (peek() !== ')') {
      if (args.length > 0) take(',');
      args.push(any());
    }
    take(')');
    const f = name.toUpperCase();
    if (f === 'ROUND' && args.length === 2) {
      const [value, digits] = args as [Part, Part];
      const n = digits.literal && /^\d$/.test(digits.text) ? Number(digits.text) : undefined;
      const step = n === undefined || n > MOST_DECIMALS ? digits.text : n === 0 ? '1' : `0.${'0'.repeat(n - 1)}1`;
      return { text: `${f}(${value.text}, ${step})`, kind: value.kind, ...amountOf(value), ...datesOf(value) };
    }
    const alike = f === 'IF' ? args.slice(1) : SAME_KIND.has(f) ? args : [];
    const money = alike.find((a) => a.kind === 'money');
    const fixed = args.map((a) => (money && alike.includes(a) ? beside(a, money) : a));
    const kind = kindOfCall(f, args, alike);
    return {
      text: `${f}(${fixed.map((a) => a.text).join(', ')})`,
      kind,
      ...(kind === 'money' ? amountOf(...args) : {}),
      ...datesOf(...args),
    };
  };

  const single = (): Part => {
    const t = take();
    if (t === '(') {
      const inner = any();
      take(')');
      return { ...inner, text: `(${inner.text})` };
    }
    if (t === '-') {
      const p = single();
      return { ...p, text: `-${p.text}` };
    }
    if (/^\d/.test(t)) return { text: t, kind: 'number', literal: true };
    if (t.startsWith('"')) return { text: t, kind: 'other' };
    if (!/^[A-Za-z_]/.test(t)) throw new NotUnderstood();
    if (peek() === '(' && t.toUpperCase() !== 'NOT') return call(t);
    const kind = kinds.get(t) ?? 'other';
    return { text: t, kind, ...(kind === 'money' ? { amount: t } : {}), ...(kind === 'date' ? { dates: [t] } : {}) };
  };

  const times = (): Part => {
    let a = single();
    while (peek() === '*' || peek() === '/') {
      const op = take();
      const b = single();
      const both = a.kind === 'money' && b.kind === 'money';
      const kind =
        both && op === '/'
          ? 'number'
          : a.kind === 'money' || b.kind === 'money'
            ? 'money'
            : a.kind === 'number' && b.kind === 'number'
              ? 'number'
              : 'other';
      a = { text: `${a.text} ${op} ${b.text}`, kind, ...(kind === 'money' ? amountOf(a, b) : {}), ...datesOf(a, b) };
    }
    return a;
  };

  const plus = (): Part => {
    let a = times();
    while (peek() === '+' || peek() === '-') {
      const op = take();
      const b = times();
      if (a.kind === 'date' && b.kind === 'number') {
        a = { text: `ADDDAYS(${a.text}, ${op === '-' ? `-(${b.text})` : b.text})`, kind: 'date', ...datesOf(a, b) };
        continue;
      }
      if (a.kind === 'date' && b.kind === 'date' && op === '-') {
        a = { text: `DAYS(${b.text}, ${a.text})`, kind: 'number', ...datesOf(a, b) };
        continue;
      }
      const [x, y] = [beside(a, b), beside(b, a)];
      a = { text: `${x.text} ${op} ${y.text}`, kind: x.kind === y.kind ? x.kind : 'other', ...amountOf(a, b), ...datesOf(a, b) };
    }
    return a;
  };

  const compared = (): Part => {
    if (word() === 'NOT') {
      take();
      return { text: `NOT ${compared().text}`, kind: 'other' };
    }
    let a = plus();
    while (COMPARISONS.has(peek()) || peek() === '&') {
      const op = take();
      const b = plus();
      const [x, y] = op === '&' ? [a, b] : [beside(a, b), beside(b, a)];
      const known = result.emptyDates === true && ORDERS.has(op) ? (datesOf(a, b).dates ?? []) : [];
      const text = `${x.text} ${op} ${y.text}`;
      a = { text: known.length === 0 ? text : `(${[...known.map((d) => `NOT ISBLANK(${d})`), text].join(' AND ')})`, kind: 'other' };
    }
    return a;
  };

  const any = (): Part => {
    let a = compared();
    while (word() === 'AND' || word() === 'OR') a = { text: `${a.text} ${take().toUpperCase()} ${compared().text}`, kind: 'other' };
    return a;
  };

  try {
    const whole = any();
    if (at < left.length) return formula;
    if (result.kind === 'number' && whole.kind === 'money') return `AMOUNT(${whole.text})`;
    if (result.kind === 'money' && whole.kind === 'number' && result.currency !== undefined)
      return `MONEY(${whole.text}, "${result.currency}")`;
    return whole.text;
  } catch {
    return formula;
  }
}
