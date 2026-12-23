import type { BlueprintCondition, BlueprintRule } from './blueprint';
import { sameName } from './keys';

/** A field as the compiler knows it (see compileObject). */
export interface RuleField {
  readonly name: string;
  readonly key: string;
  readonly type: string;
  readonly options: readonly { id: string; label: string }[];
  readonly currency?: string;
}

/** A condition with keys, for tests that need to know what a rule asks. */
export interface CompiledCondition {
  readonly field: string;
  readonly is: BlueprintCondition['is'];
  readonly otherField?: string;
  /**
   * The constant compared with, as stored: a number (also a money amount), a date or date and time
   * as ISO text, a choice's id, true or false, or text.
   */
  readonly value?: string | number | boolean;
  /** For an amount of money compared with: its currency, when the rule names one. */
  readonly currency?: string;
}

export interface CompiledRule {
  readonly name: string;
  /** The move (event) it guards; undefined: every save. */
  readonly move?: string;
  /** The rule applies only while these hold. */
  readonly when?: readonly CompiledCondition[];
  readonly conditions: readonly CompiledCondition[];
}

/** A validation model's elements: an input per field used, a check per rule. */
export interface RuleModel {
  readonly elements: readonly Record<string, unknown>[];
}

/** The logic engine's input type for a field; undefined when rules cannot look at it. */
function inputType(type: string): 'text' | 'number' | 'money' | 'date' | 'bool' | undefined {
  switch (type) {
    case 'text':
    case 'longText':
    case 'email':
    case 'phone':
    case 'url':
    case 'select':
    case 'relation':
    case 'datetime':
      // A date and time is stored as one ISO instant in UTC, so text order is time order.
      return 'text';
    case 'integer':
    case 'decimal':
      return 'number';
    case 'money':
      return 'money';
    case 'date':
      return 'date';
    case 'boolean':
      return 'bool';
    default:
      return undefined;
  }
}

const ORDER = new Set(['greater', 'greaterOrEqual', 'less', 'lessOrEqual']);
const OP: Record<string, string> = {
  equal: '=',
  notEqual: '<>',
  greater: '>',
  greaterOrEqual: '>=',
  less: '<',
  lessOrEqual: '<=',
};

/** The comparisons a field type allows besides filled and empty. */
function allows(type: string, is: string): boolean {
  if (is === 'filled' || is === 'empty') return true;
  // Links compare with links (the same record or not), by id.
  if (type === 'relation') return is === 'equal' || is === 'notEqual';
  if (type === 'multiSelect' || type === 'status') return false;
  if (ORDER.has(is)) return ['integer', 'decimal', 'money', 'date', 'datetime'].includes(type);
  return true;
}

function quote(s: string): string | undefined {
  return /["\n\r]/.test(s) ? undefined : `"${s}"`;
}

/** A value written in a blueprint as a formula literal for a field; undefined with a reason when it cannot be. */
function literal(
  f: RuleField,
  v: string | number | boolean,
  ref: string,
): { ok: string; value: string | number | boolean } | { error: string } {
  switch (f.type) {
    case 'integer':
    case 'decimal': {
      const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
      return Number.isFinite(n) ? { ok: String(n), value: n } : { error: `"${String(v)}" is not a number` };
    }
    case 'money': {
      if (typeof v === 'number') return { ok: `MONEY(${String(v)}, ${f.currency ? `"${f.currency}"` : `CURRENCY(${ref})`})`, value: v };
      const m = /^\s*(-?[\d,]+(?:\.\d+)?)\s*([A-Za-z]{3})?\s*$/.exec(String(v));
      if (!m) return { error: `"${String(v)}" is not an amount of money` };
      const currency = m[2]?.toUpperCase() ?? f.currency;
      const amount = (m[1] ?? '').replace(/,/g, '');
      return { ok: `MONEY(${amount}, ${currency ? `"${currency}"` : `CURRENCY(${ref})`})`, value: Number(amount) };
    }
    case 'date':
      return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())
        ? { ok: `DATE("${v.trim()}")`, value: v.trim() }
        : { error: `"${String(v)}" is not a date such as 2027-03-01` };
    case 'datetime': {
      const at = typeof v === 'string' ? Date.parse(v.includes('T') ? v : v.replace(' ', 'T')) : Number.NaN;
      return Number.isNaN(at)
        ? { error: `"${String(v)}" is not a date and time` }
        : { ok: `"${new Date(at).toISOString()}"`, value: new Date(at).toISOString() };
    }
    case 'boolean':
      if (typeof v === 'boolean') return { ok: v ? 'TRUE' : 'FALSE', value: v };
      if (/^(true|yes)$/i.test(String(v))) return { ok: 'TRUE', value: true };
      if (/^(false|no)$/i.test(String(v))) return { ok: 'FALSE', value: false };
      return { error: `"${String(v)}" is not true or false` };
    case 'select': {
      const o = f.options.find((x) => sameName(x.label, String(v)) || x.id === v);
      return o ? { ok: `"${o.id}"`, value: o.id } : { error: `"${String(v)}" is not one of the choices of ${f.name}` };
    }
    default: {
      const q = quote(String(v));
      return q ? { ok: q, value: String(v) } : { error: `"${String(v)}" has quotes or line breaks, which a rule cannot compare` };
    }
  }
}

/**
 * Compile an object's rules into validation models: one checked on every save, and one per guarded
 * move. On save, a comparison applies once its fields are filled (empty is for "required" to
 * decide); before a move, an empty field fails it, so "paid at least the total" needs a payment.
 * Problems are reported, never guessed around.
 */
export function compileRules(
  objectName: string,
  rules: readonly BlueprintRule[],
  fields: readonly RuleField[],
  moves: readonly { name: string; event: string }[],
  problems: string[],
): { save?: RuleModel; byMove: ReadonlyMap<string, RuleModel>; compiled: CompiledRule[] } {
  const save: { inputs: Set<string>; checks: Record<string, unknown>[] } = { inputs: new Set(), checks: [] };
  const byMove = new Map<string, { inputs: Set<string>; checks: Record<string, unknown>[] }>();
  const compiled: CompiledRule[] = [];
  let n = 0;
  for (const r of rules) {
    const where = `${objectName}: rule "${r.name}"`;
    let move: string | undefined;
    if (r.move !== undefined) {
      const m = moves.find((x) => sameName(x.name, r.move ?? '') || x.event === r.move);
      if (!m) {
        problems.push(`${where} guards "${r.move}", which is not a move of ${objectName}'s status flow`);
        continue;
      }
      move = m.event;
    }
    const used = new Set<string>();
    const main = conditionsFormula(where, objectName, r.conditions, fields, move === undefined ? 'save' : 'move', used, problems);
    // "When" conditions hold only on filled fields: a blank field means the rule does not apply.
    const when =
      r.when !== undefined && r.when.length > 0 ? conditionsFormula(where, objectName, r.when, fields, 'move', used, problems) : undefined;
    const ok = main !== undefined && (r.when === undefined || r.when.length === 0 || when !== undefined);
    const parts = main ? [when ? `IF(${when.formula}, ${main.formula}, TRUE)` : main.formula] : [];
    const conds = main?.conditions ?? [];
    if (!ok || parts.length === 0) continue;
    n += 1;
    const target = move === undefined ? save : (byMove.get(move) ?? { inputs: new Set<string>(), checks: [] });
    if (move !== undefined) byMove.set(move, target);
    for (const k of used) target.inputs.add(k);
    target.checks.push({
      id: `rule${String(n)}`,
      kind: 'check',
      name: `rule${String(n)}`,
      formula: parts.join(' AND '),
      message: r.message,
    });
    compiled.push({
      name: r.name,
      ...(move !== undefined ? { move } : {}),
      ...(when ? { when: when.conditions } : {}),
      conditions: conds,
    });
  }
  const model = (m: { inputs: Set<string>; checks: Record<string, unknown>[] }): RuleModel => ({
    elements: [
      ...[...m.inputs].map((k) => ({
        id: `in.${k}`,
        kind: 'input',
        name: k,
        type: inputType(fields.find((f) => f.key === k)?.type ?? ''),
      })),
      ...m.checks,
    ],
  });
  return {
    ...(save.checks.length > 0 ? { save: model(save) } : {}),
    byMove: new Map([...byMove].map(([k, v]) => [k, model(v)])),
    compiled,
  };
}

/**
 * Conditions as one formula, all of them holding. In "save" mode a comparison holds while one of
 * its fields is empty; in "move" mode an empty field fails it. Undefined, with problems, when one
 * cannot be compiled.
 */
function conditionsFormula(
  where: string,
  objectName: string,
  list: readonly BlueprintCondition[],
  fields: readonly RuleField[],
  mode: 'save' | 'move',
  used: Set<string>,
  problems: string[],
): { formula: string; conditions: CompiledCondition[] } | undefined {
  const parts: string[] = [];
  const conds: CompiledCondition[] = [];
  let ok = true;
  for (const c of list) {
    const f = fields.find((x) => sameName(x.name, c.field) || x.key === c.field);
    if (!f || inputType(f.type) === undefined) {
      problems.push(f ? `${where}: a rule cannot look at "${c.field}" (${f.type})` : `${where}: ${objectName} has no field "${c.field}"`);
      ok = false;
      continue;
    }
    if (!allows(f.type, c.is)) {
      problems.push(`${where}: "${c.field}" cannot be ${c.is === 'equal' || c.is === 'notEqual' ? 'compared' : 'ordered'} (${f.type})`);
      ok = false;
      continue;
    }
    used.add(f.key);
    if (c.is === 'filled' || c.is === 'empty') {
      parts.push(c.is === 'filled' ? `NOT ISBLANK(${f.key})` : `ISBLANK(${f.key})`);
      conds.push({ field: f.key, is: c.is });
      continue;
    }
    let right: string;
    let value: string | number | boolean | undefined;
    let currency: string | undefined;
    const refs = [f.key];
    if (c.otherField !== undefined) {
      const g = fields.find((x) => sameName(x.name, c.otherField ?? '') || x.key === c.otherField);
      const same = (t: string): string => (t === 'integer' || t === 'decimal' ? 'number' : t);
      if (!g || inputType(g.type) === undefined || same(g.type) !== same(f.type)) {
        problems.push(
          g
            ? `${where}: "${c.field}" and "${c.otherField}" are different kinds of value`
            : `${where}: ${objectName} has no field "${c.otherField}"`,
        );
        ok = false;
        continue;
      }
      used.add(g.key);
      refs.push(g.key);
      right = g.key;
    } else if (f.type === 'relation') {
      problems.push(`${where}: "${c.field}" can only be compared with another link field`);
      ok = false;
      continue;
    } else if (c.value !== undefined) {
      const lit = literal(f, c.value, f.key);
      if ('error' in lit) {
        problems.push(`${where}: ${lit.error}`);
        ok = false;
        continue;
      }
      right = lit.ok;
      value = lit.value;
      const cur = f.type === 'money' ? /MONEY\([^,]+, "([A-Z]{3})"\)/.exec(lit.ok)?.[1] : undefined;
      if (cur !== undefined) currency = cur;
    } else {
      problems.push(`${where}: say what "${c.field}" is compared with`);
      ok = false;
      continue;
    }
    const cmp = `${f.key} ${OP[c.is] ?? '='} ${right}`;
    parts.push(
      mode === 'save'
        ? `(${[...refs.map((x) => `ISBLANK(${x})`), `(${cmp})`].join(' OR ')})`
        : `(${[...refs.map((x) => `NOT ISBLANK(${x})`), `(${cmp})`].join(' AND ')})`,
    );
    conds.push({
      field: f.key,
      is: c.is,
      ...(c.otherField !== undefined ? { otherField: right } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(currency !== undefined ? { currency } : {}),
    });
  }
  return ok && parts.length > 0 ? { formula: parts.join(' AND '), conditions: conds } : undefined;
}
