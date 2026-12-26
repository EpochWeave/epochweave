/**
 * Connector templates (ADR 0038): `{{ expression }}` inside strings. An expression reads values by
 * path, joins text with `+`, falls back with `??` and calls a fixed list of functions. It cannot run
 * code, reach the prototype chain or call anything not listed here.
 */

export type Expr =
  | { readonly t: 'lit'; readonly v: string | number | boolean | null }
  | { readonly t: 'path'; readonly root: string; readonly segs: readonly (string | number)[] }
  | { readonly t: 'call'; readonly fn: string; readonly args: readonly Expr[] }
  | { readonly t: 'concat'; readonly parts: readonly Expr[] }
  | { readonly t: 'default'; readonly left: Expr; readonly right: Expr };

export interface Template {
  /** Text and expressions in order. */
  readonly parts: readonly (string | Expr)[];
  /** The whole string is one expression: its value keeps its type. */
  readonly whole: boolean;
}

export class TemplateError extends Error {}

/** What templates can read, and the clock and id source the functions use. */
export interface TemplateScope {
  readonly values: Readonly<Record<string, unknown>>;
  readonly now: () => Date;
  readonly uuid: () => string;
}

export const TEMPLATE_FUNCTIONS = [
  'base64',
  'base64url',
  'urlencode',
  'lower',
  'upper',
  'trim',
  'json',
  'string',
  'number',
  'join',
  'now',
  'formatDate',
  'uuid',
] as const;
const FUNCTIONS = new Set<string>(TEMPLATE_FUNCTIONS);
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_LENGTH = 4000;

type Tok =
  | { k: 'id'; v: string }
  | { k: 'str'; v: string }
  | { k: 'num'; v: number }
  | { k: 'op'; v: '+' | '??' | '.' | '[' | ']' | '(' | ')' | ',' };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src.charAt(i);
    if (/\s/.test(c)) {
      i++;
    } else if (c === '?' && src[i + 1] === '?') {
      out.push({ k: 'op', v: '??' });
      i += 2;
    } else if ('+.[](),'.includes(c)) {
      out.push({ k: 'op', v: c as '+' });
      i++;
    } else if (c === '"' || c === "'") {
      let s = '';
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\' && i + 1 < src.length) i++;
        s += src.charAt(i);
        i++;
      }
      if (i >= src.length) throw new TemplateError('A text value is not closed');
      i++;
      out.push({ k: 'str', v: s });
    } else if (/[0-9]/.test(c)) {
      const m = /^\d+(\.\d+)?/.exec(src.slice(i));
      const text = m?.[0] ?? c;
      out.push({ k: 'num', v: Number(text) });
      i += text.length;
    } else if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i));
      const text = m?.[0] ?? c;
      out.push({ k: 'id', v: text });
      i += text.length;
    } else {
      throw new TemplateError(`Unexpected "${c}"`);
    }
  }
  return out;
}

class Parser {
  private i = 0;
  constructor(private readonly toks: readonly Tok[]) {}

  parse(): Expr {
    if (this.toks.length === 0) throw new TemplateError('An empty {{ }}');
    const e = this.fallback();
    if (this.i < this.toks.length) throw new TemplateError('Unexpected text after the expression');
    return e;
  }

  private peek(): Tok | undefined {
    return this.toks[this.i];
  }

  private isOp(v: string): boolean {
    const t = this.peek();
    return t?.k === 'op' && t.v === v;
  }

  private expect(v: string): void {
    if (!this.isOp(v)) throw new TemplateError(`Expected "${v}"`);
    this.i++;
  }

  private fallback(): Expr {
    let left = this.concat();
    while (this.isOp('??')) {
      this.i++;
      left = { t: 'default', left, right: this.concat() };
    }
    return left;
  }

  private concat(): Expr {
    const parts = [this.primary()];
    while (this.isOp('+')) {
      this.i++;
      parts.push(this.primary());
    }
    return parts.length === 1 ? (parts[0] as Expr) : { t: 'concat', parts };
  }

  private primary(): Expr {
    const t = this.peek();
    if (!t) throw new TemplateError('The expression ends too early');
    this.i++;
    if (t.k === 'str' || t.k === 'num') return { t: 'lit', v: t.v };
    if (t.k === 'op') {
      if (t.v !== '(') throw new TemplateError(`Unexpected "${t.v}"`);
      const e = this.fallback();
      this.expect(')');
      return e;
    }
    if (t.v === 'true' || t.v === 'false') return { t: 'lit', v: t.v === 'true' };
    if (t.v === 'null') return { t: 'lit', v: null };
    if (this.isOp('(')) {
      if (!FUNCTIONS.has(t.v)) throw new TemplateError(`There is no function ${t.v}`);
      this.i++;
      const args: Expr[] = [];
      if (!this.isOp(')')) {
        args.push(this.fallback());
        while (this.isOp(',')) {
          this.i++;
          args.push(this.fallback());
        }
      }
      this.expect(')');
      return { t: 'call', fn: t.v, args };
    }
    const segs: (string | number)[] = [];
    for (;;) {
      if (this.isOp('.')) {
        this.i++;
        const n = this.peek();
        if (n?.k !== 'id') throw new TemplateError('Expected a name after "."');
        this.i++;
        segs.push(n.v);
      } else if (this.isOp('[')) {
        this.i++;
        const n = this.peek();
        if (n?.k !== 'str' && n?.k !== 'num') throw new TemplateError('Expected a name or number in [ ]');
        this.i++;
        segs.push(n.v);
        this.expect(']');
      } else break;
    }
    for (const s of [t.v, ...segs]) if (typeof s === 'string' && FORBIDDEN.has(s)) throw new TemplateError(`"${s}" cannot be read`);
    return { t: 'path', root: t.v, segs };
  }
}

/** Parse one template string. Throws TemplateError with a reason. */
export function parseTemplate(src: string): Template {
  if (src.length > MAX_LENGTH) throw new TemplateError(`A template may be at most ${MAX_LENGTH} characters`);
  const parts: (string | Expr)[] = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{{', i);
    if (open < 0) {
      parts.push(src.slice(i));
      break;
    }
    if (open > i) parts.push(src.slice(i, open));
    const close = src.indexOf('}}', open + 2);
    if (close < 0) throw new TemplateError('A {{ is not closed with }}');
    parts.push(new Parser(tokenize(src.slice(open + 2, close))).parse());
    i = close + 2;
  }
  const exprs = parts.filter((p) => typeof p !== 'string');
  return { parts, whole: parts.length === 1 && exprs.length === 1 };
}

/** Every path an expression reads, as [root, first name] (first name may be undefined). */
export function templatePaths(t: Template): { root: string; name: string | number | undefined }[] {
  const out: { root: string; name: string | number | undefined }[] = [];
  const walk = (e: Expr): void => {
    if (e.t === 'path') out.push({ root: e.root, name: e.segs[0] });
    else if (e.t === 'call') e.args.forEach(walk);
    else if (e.t === 'concat') e.parts.forEach(walk);
    else if (e.t === 'default') {
      walk(e.left);
      walk(e.right);
    }
  };
  for (const p of t.parts) if (typeof p !== 'string') walk(p);
  return out;
}

function lookup(base: unknown, segs: readonly (string | number)[]): unknown {
  let cur = base;
  for (const s of segs) {
    if (cur === null || cur === undefined) return undefined;
    if (typeof s === 'number') {
      if (!Array.isArray(cur)) return undefined;
      cur = (cur as unknown[])[s];
    } else {
      if (typeof cur !== 'object' || FORBIDDEN.has(s) || !Object.hasOwn(cur, s)) return undefined;
      cur = (cur as Record<string, unknown>)[s];
    }
  }
  return cur;
}

const asText = (v: unknown): string | undefined => {
  if (v === undefined) return undefined;
  if (v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
};

function evaluate(e: Expr, scope: TemplateScope): unknown {
  switch (e.t) {
    case 'lit':
      return e.v;
    case 'path':
      return lookup(Object.hasOwn(scope.values, e.root) ? scope.values[e.root] : undefined, e.segs);
    case 'default': {
      const l = evaluate(e.left, scope);
      return l === undefined || l === null || l === '' ? evaluate(e.right, scope) : l;
    }
    case 'concat': {
      let s = '';
      for (const p of e.parts) {
        const v = asText(evaluate(p, scope));
        if (v === undefined) return undefined;
        s += v;
      }
      return s;
    }
    case 'call':
      return call(
        e.fn,
        e.args.map((a) => evaluate(a, scope)),
        scope,
      );
  }
}

function call(fn: string, args: readonly unknown[], scope: TemplateScope): unknown {
  const [a, b, c] = args;
  const text = (v: unknown): string | undefined => asText(v);
  switch (fn) {
    case 'base64':
    case 'base64url': {
      const s = text(a);
      return s === undefined ? undefined : Buffer.from(s, 'utf8').toString(fn === 'base64' ? 'base64' : 'base64url');
    }
    case 'urlencode': {
      const s = text(a);
      return s === undefined ? undefined : encodeURIComponent(s);
    }
    case 'lower':
      return text(a)?.toLowerCase();
    case 'upper':
      return text(a)?.toUpperCase();
    case 'trim':
      return text(a)?.trim();
    case 'json':
      return a === undefined ? undefined : JSON.stringify(a);
    case 'string':
      return text(a);
    case 'number': {
      if (a === undefined || a === null || a === '') return undefined;
      const n = Number(a);
      return Number.isFinite(n) ? n : undefined;
    }
    case 'join':
      return Array.isArray(a) ? a.map((x) => asText(x) ?? '').join(text(b) ?? ',') : text(a);
    case 'uuid':
      return scope.uuid();
    case 'now':
      return formatDate(scope.now(), text(a) ?? 'iso', text(b));
    case 'formatDate': {
      if (a === undefined || a === null || a === '') return undefined;
      const d = a instanceof Date ? a : new Date(typeof a === 'number' ? a : (asText(a) ?? ''));
      if (Number.isNaN(d.getTime())) return undefined;
      return formatDate(d, text(b) ?? 'iso', text(c));
    }
    default:
      throw new TemplateError(`There is no function ${fn}`);
  }
}

/**
 * Format a date: "iso", "unix" (seconds), "unixMs", or a pattern of yyyy MM dd HH mm ss SSS
 * (other letters are kept), in a time zone (default UTC).
 */
export function formatDate(d: Date, format: string, timeZone?: string): string {
  if (format === 'iso') return d.toISOString();
  if (format === 'unix') return String(Math.floor(d.getTime() / 1000));
  if (format === 'unixMs') return String(d.getTime());
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: timeZone ?? 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      })
        .formatToParts(d)
        .map((p) => [p.type, p.value]),
    );
  } catch {
    throw new TemplateError(`Unknown time zone ${timeZone ?? ''}`);
  }
  const ms = String(d.getUTCMilliseconds()).padStart(3, '0');
  return format.replace(/yyyy|MM|dd|HH|mm|ss|SSS/g, (tok) =>
    tok === 'yyyy'
      ? (parts['year'] ?? '')
      : tok === 'MM'
        ? (parts['month'] ?? '')
        : tok === 'dd'
          ? (parts['day'] ?? '')
          : tok === 'HH'
            ? (parts['hour'] ?? '')
            : tok === 'mm'
              ? (parts['minute'] ?? '')
              : tok === 'ss'
                ? (parts['second'] ?? '')
                : ms,
  );
}

/**
 * The value of a template. A whole-expression template keeps the value's type; a mixed one gives
 * text, or undefined when any expression in it is missing (so the key it fills is left out).
 */
export function renderTemplate(t: Template, scope: TemplateScope): unknown {
  if (t.whole) return evaluate(t.parts[0] as Expr, scope);
  let s = '';
  for (const p of t.parts) {
    if (typeof p === 'string') {
      s += p;
      continue;
    }
    const v = asText(evaluate(p, scope));
    if (v === undefined) return undefined;
    s += v;
  }
  return s;
}

/** Parse and render a string in one go (parsing is cheap; definitions are checked at save). */
export function render(src: string, scope: TemplateScope): unknown {
  return src.includes('{{') ? renderTemplate(parseTemplate(src), scope) : src;
}

/** Render every string in a JSON value; object keys whose value comes out missing are left out. */
export function renderJson(value: unknown, scope: TemplateScope): unknown {
  if (typeof value === 'string') return render(value, scope);
  if (Array.isArray(value)) return value.map((v) => renderJson(v, scope)).filter((v) => v !== undefined);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const r = renderJson(v, scope);
      if (r !== undefined) out[k] = r;
    }
    return out;
  }
  return value;
}

/** Read a dot path ("data.items", "items[0].id") from JSON. Empty or undefined: the value itself. */
export function readPath(value: unknown, path: string | undefined): unknown {
  if (path === undefined || path === '') return value;
  const segs: (string | number)[] = [];
  for (const m of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
    if (m[2] !== undefined) segs.push(Number(m[2]));
    else if (m[1] !== undefined) segs.push(m[1]);
  }
  return lookup(value, segs);
}
