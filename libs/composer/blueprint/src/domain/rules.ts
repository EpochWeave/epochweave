import type { ModelAggregate } from '@ew/shared/contracts';
import type { BlueprintCondition, BlueprintRule } from './blueprint';
import { sameName } from './keys';

/** A field as the compiler knows it (see compileObject). */
export interface RuleField {
  readonly name: string;
  readonly key: string;
  readonly type: string;
  readonly options: readonly { id: string; label: string }[];
  readonly currency?: string;
  /** For a link: the object it points to. */
  readonly target?: string;
  /** The system works it out; nobody fills it in. */
  readonly calculated?: boolean;
  /** What it is worked out to depends on other records too: stock, a balance. */
  readonly byOthers?: boolean;
  /** For a link: the record is part of the one it points to. */
  readonly parent?: boolean;
}

/** A field a condition names: one of the record's own, or "Link.Field" of the record a link points to. */
interface Ref {
  /** How the formula reads it. */
  readonly expr: string;
  readonly field: RuleField;
  /** The record's own field it goes through (the link, for a linked field). */
  readonly own: string;
  /** For a linked field: its key on the linked record. */
  readonly sub?: string;
  /** Two links deep: the key on the record the linked record links to ("Loan.Member.Name"). */
  readonly subSub?: string;
  /** The linked record's link is read as a record (some rule goes through it). */
  readonly deep?: boolean;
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
  /** The field is a count or sum over other records. */
  readonly aggregate?: true;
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
  readonly aggregates?: Readonly<Record<string, ModelAggregate>>;
  /** Inputs holding the calendar day of a date-time field, in the workspace's time zone. */
  readonly days?: Readonly<Record<string, string>>;
  /** Checks that other records may not break either: stock does not go below nothing by a sale (ADR 0065). */
  readonly alwaysHold?: readonly string[];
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
    case 'status':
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

function allows(type: string, is: string): boolean {
  if (is === 'filled' || is === 'empty') return true;
  // Links compare with links (the same record or not), by id.
  if (type === 'relation') return is === 'equal' || is === 'notEqual';
  // A stage is one of its states: the same, or not.
  if (type === 'status') return is === 'equal' || is === 'notEqual';
  if (type === 'multiSelect') return false;
  if (ORDER.has(is)) return ['integer', 'decimal', 'money', 'date', 'datetime'].includes(type);
  return true;
}

function quote(s: string): string | undefined {
  return /["\n\r]/.test(s) ? undefined : `"${s}"`;
}

/** A value written in a blueprint as a formula literal for a field; undefined with a reason when it cannot be. */
export function literal(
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
    case 'select':
    case 'status': {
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
  linkedFieldsOf: (target: string) => readonly RuleField[] | undefined = () => undefined,
  objectNamed: (name: string) => { key: string; fields: readonly RuleField[] } | undefined = () => undefined,
): { save?: RuleModel; byMove: ReadonlyMap<string, RuleModel>; compiled: CompiledRule[] } {
  // Links that rules read as records ("Customer.Credit limit"): the model gets the linked record,
  // and the link itself is read as its id.
  const own = (name: string): RuleField | undefined => fields.find((x) => sameName(x.name, name) || x.key === name);
  const asRecord = new Set<string>();
  const subTypes = new Map<string, Map<string, unknown>>();
  // The stage answers to "Status", "Stage" or "Stages" as well.
  const findSub = (list: readonly RuleField[], name: string): RuleField | undefined =>
    list.find((x) => sameName(x.name, name) || x.key === name) ??
    (['status', 'stage', 'stages'].some((n) => sameName(n, name)) ? list.find((x) => x.type === 'status') : undefined);
  // Links of linked records that some rule follows further ("Loan.Member.Name").
  const deep = new Set<string>();
  for (const r of rules)
    for (const c of [...r.conditions, ...(r.when ?? [])])
      for (const n of [c.field, c.otherField]) {
        if (n === undefined || own(n)) continue;
        const parts = n.split('.');
        const link = parts.length > 1 ? own(parts[0] ?? '') : undefined;
        if (link?.type !== 'relation') continue;
        asRecord.add(link.key);
        if (parts.length === 3 && link.target !== undefined) {
          const sub = findSub(linkedFieldsOf(link.target) ?? [], parts[1] ?? '');
          if (sub?.type === 'relation') deep.add(`${link.key}.${sub.key}`);
        }
      }
  const resolve = (name: string): Ref | string => {
    const parts = name.split('.');
    if (parts.length > 1 && !own(name)) {
      if (parts.length > 3) return `a rule can follow at most two links, not "${name}"`;
      const [linkName = '', subName = '', subSubName] = parts;
      const link = own(linkName);
      if (link?.type !== 'relation' || link.target === undefined) return `${objectName} has no link field "${linkName}"`;
      const sub = findSub(linkedFieldsOf(link.target) ?? [], subName);
      if (!sub) return `the record "${link.name}" links to has no field "${subName}"`;
      const through = `${link.key}.${sub.key}`;
      if (subSubName === undefined) {
        // A link of the linked record compares as its id, like any link.
        const isDeep = sub.type === 'relation' && deep.has(through);
        return { expr: isDeep ? `${through}.id` : through, field: sub, own: link.key, sub: sub.key, ...(isDeep ? { deep: true } : {}) };
      }
      if (sub.type !== 'relation' || sub.target === undefined)
        return `"${link.name}.${sub.name}" is not a link, so "${name}" cannot follow it`;
      const subSub = findSub(linkedFieldsOf(sub.target) ?? [], subSubName);
      if (!subSub) return `the record "${link.name}.${sub.name}" links to has no field "${subSubName}"`;
      return { expr: `${through}.${subSub.key}`, field: subSub, own: link.key, sub: sub.key, subSub: subSub.key };
    }
    const f = own(name);
    if (!f) return `${objectName} has no field "${name}"`;
    return { expr: asRecord.has(f.key) ? `${f.key}.id` : f.key, field: f, own: f.key };
  };
  // Counts and sums over other records become named inputs the platform computes.
  const aggTypes = new Map<string, { spec: ModelAggregate; type: unknown }>();
  const aggregate = (c: BlueprintCondition): Ref | string => {
    const a = c.count ?? c.sum;
    if (a === undefined) return 'say which field the condition is about';
    const of = objectNamed(a.of);
    if (!of) return `there is no object "${a.of}" to ${c.count ? 'count' : 'add up'}`;
    const where: ModelAggregate['where'][number][] = [];
    for (const w of a.where) {
      const tf = of.fields.find((x) => sameName(x.name, w.field) || x.key === w.field);
      if (!tf) return `${a.of} has no field "${w.field}"`;
      const op = (
        { equal: 'eq', notEqual: 'neq', greater: 'gt', greaterOrEqual: 'gte', less: 'lt', lessOrEqual: 'lte', oneOf: 'in' } as const
      )[w.is];
      if (w.thisRecord === true) where.push({ field: tf.key, op, this: 'id' });
      else if (w.thisField !== undefined) {
        const mine = own(w.thisField);
        if (!mine) return `${objectName} has no field "${w.thisField}"`;
        where.push({ field: tf.key, op, this: mine.key });
      } else if (op === 'in') {
        if (!Array.isArray(w.value)) return `give a list of values for ${a.of}'s "${w.field}" to be one of`;
        const values: (string | number)[] = [];
        for (const v of w.value) {
          const lit = literal(tf, v, tf.key);
          if ('error' in lit) return lit.error;
          if (typeof lit.value !== 'string' && typeof lit.value !== 'number') return `"${String(v)}" cannot be one of a list`;
          values.push(lit.value);
        }
        where.push({ field: tf.key, op, value: values });
      } else if (Array.isArray(w.value)) {
        return `${a.of}'s "${w.field}" is compared with one value; use oneOf for a list`;
      } else if (w.value !== undefined) {
        const lit = literal(tf, w.value, tf.key);
        if ('error' in lit) return lit.error;
        // An unticked box is false: "is false" also matches records where it was never set.
        if (tf.type === 'boolean' && lit.value === false && (op === 'eq' || op === 'neq'))
          where.push({ field: tf.key, op: op === 'eq' ? 'neq' : 'eq', value: true });
        else where.push({ field: tf.key, op, value: lit.value });
      } else return `say what ${a.of}'s "${w.field}" is compared with`;
    }
    let sumField: RuleField | undefined;
    if (c.sum !== undefined) {
      sumField = of.fields.find((x) => sameName(x.name, c.sum?.field ?? '') || x.key === c.sum?.field);
      if (!sumField || !['integer', 'decimal', 'money'].includes(sumField.type))
        return `${a.of} has no number or money field "${c.sum.field}" to add up`;
    }
    const name = `agg${String(aggTypes.size + 1)}`;
    aggTypes.set(name, {
      spec: { measure: c.count ? 'count' : 'sum', object: of.key, ...(sumField ? { field: sumField.key } : {}), where },
      type: sumField ? inputType(sumField.type) : 'number',
    });
    const label = c.count ? `the number of ${a.of}` : `the sum of ${a.of} ${c.sum?.field ?? ''}`;
    return {
      expr: name,
      field: {
        name: label,
        key: name,
        type: sumField?.type ?? 'integer',
        options: [],
        ...(sumField?.currency ? { currency: sumField.currency } : {}),
      },
      own: name,
    };
  };
  // A date-time compared with a date is compared by its calendar day in the workspace's time
  // zone: the platform fills a "day" input from the field.
  const dayInputs = new Map<string, string>();
  const dayOf = (r: Ref): Ref | undefined => {
    if (r.field.type !== 'datetime' || r.sub !== undefined) return undefined;
    let name = `${r.field.key}Day`;
    while (fields.some((f) => f.key === name) && dayInputs.get(name) !== r.field.key) name = `${name}X`;
    dayInputs.set(name, r.field.key);
    return { expr: name, field: { ...r.field, key: name, type: 'date' }, own: name };
  };
  const save: { inputs: Set<string>; checks: Record<string, unknown>[] } = { inputs: new Set(), checks: [] };
  const byMove = new Map<string, { inputs: Set<string>; checks: Record<string, unknown>[] }>();
  const compiled: CompiledRule[] = [];
  const always: string[] = [];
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
    const main = conditionsFormula(
      where,
      r.conditions,
      resolve,
      aggregate,
      move === undefined ? 'save' : 'move',
      used,
      subTypes,
      problems,
      dayOf,
    );
    // "When" conditions hold only on filled fields: a blank field means the rule does not apply.
    const when =
      r.when !== undefined && r.when.length > 0
        ? conditionsFormula(where, r.when, resolve, aggregate, 'move', used, subTypes, problems, dayOf)
        : undefined;
    const ok = main !== undefined && (r.when === undefined || r.when.length === 0 || when !== undefined);
    const parts = main ? [when ? `IF(${when.formula}, ${main.formula}, TRUE)` : main.formula] : [];
    const conds = main?.conditions ?? [];
    if (!ok || parts.length === 0) continue;
    n += 1;
    const target = move === undefined ? save : (byMove.get(move) ?? { inputs: new Set<string>(), checks: [] });
    if (move !== undefined) byMove.set(move, target);
    for (const k of used) target.inputs.add(k);
    if (move === undefined && [...used].some((k) => fields.find((f) => f.key === k)?.byOthers === true)) always.push(`rule${String(n)}`);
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
  const model = (m: { inputs: Set<string>; checks: Record<string, unknown>[] }): RuleModel => {
    const aggs = Object.fromEntries([...m.inputs].flatMap((k) => (aggTypes.has(k) ? [[k, aggTypes.get(k)?.spec as ModelAggregate]] : [])));
    const days = Object.fromEntries([...m.inputs].flatMap((k) => (dayInputs.has(k) ? [[k, dayInputs.get(k) as string]] : [])));
    return {
      ...(Object.keys(aggs).length > 0 ? { aggregates: aggs } : {}),
      ...(Object.keys(days).length > 0 ? { days } : {}),
      elements: [
        ...[...m.inputs].map((k) => ({
          id: `in.${k}`,
          kind: 'input',
          name: k,
          type: dayInputs.has(k)
            ? 'date'
            : aggTypes.has(k)
              ? aggTypes.get(k)?.type
              : asRecord.has(k)
                ? { record: { id: 'text', ...Object.fromEntries(subTypes.get(k) ?? []) } }
                : inputType(fields.find((f) => f.key === k)?.type ?? ''),
        })),
        ...m.checks,
      ],
    };
  };
  return {
    ...(save.checks.length > 0 ? { save: { ...model(save), ...(always.length > 0 ? { alwaysHold: always } : {}) } } : {}),
    byMove: new Map([...byMove].map(([k, v]) => [k, model(v)])),
    compiled,
  };
}

/**
 * Conditions as one formula, all of them holding. In "save" mode a comparison holds while one of
 * its fields is empty; in "move" mode an empty field fails it. Undefined, with problems, when one
 * cannot be compiled.
 */
/** Whether `left <test> right` holds for two numbers. */
function holds(test: BlueprintCondition['is'], left: number, right: number): boolean {
  switch (test) {
    case 'equal':
      return left === right;
    case 'notEqual':
      return left !== right;
    case 'greater':
      return left > right;
    case 'greaterOrEqual':
      return left >= right;
    case 'less':
      return left < right;
    case 'lessOrEqual':
      return left <= right;
    default:
      return false;
  }
}

function conditionsFormula(
  where: string,
  list: readonly BlueprintCondition[],
  resolve: (name: string) => Ref | string,
  aggregate: (c: BlueprintCondition) => Ref | string,
  mode: 'save' | 'move',
  used: Set<string>,
  subTypes: Map<string, Map<string, unknown>>,
  problems: string[],
  dayOf: (r: Ref) => Ref | undefined = () => undefined,
): { formula: string; conditions: CompiledCondition[] } | undefined {
  const parts: string[] = [];
  const conds: CompiledCondition[] = [];
  let ok = true;
  const use = (r: Ref): void => {
    used.add(r.own);
    if (r.sub !== undefined) {
      const m = subTypes.get(r.own) ?? new Map<string, unknown>();
      if (r.deep === true || r.subSub !== undefined) {
        const prev = m.get(r.sub);
        const rec: Record<string, unknown> =
          prev !== null && typeof prev === 'object' && 'record' in prev
            ? (prev as { record: Record<string, unknown> }).record
            : { id: 'text' };
        if (r.subSub !== undefined) rec[r.subSub] = inputType(r.field.type) ?? 'text';
        m.set(r.sub, { record: rec });
      } else m.set(r.sub, inputType(r.field.type) ?? 'text');
      subTypes.set(r.own, m);
    }
  };
  for (const c of list) {
    const ref = c.field !== undefined ? resolve(c.field) : aggregate(c);
    const label = c.field ?? (typeof ref === 'string' ? 'it' : ref.field.name);
    if (typeof ref === 'string') {
      problems.push(`${where}: ${ref}`);
      ok = false;
      continue;
    }
    const f = ref.field;
    if (inputType(f.type) === undefined) {
      problems.push(`${where}: a rule cannot look at "${label}" (${f.type})`);
      ok = false;
      continue;
    }
    if (!allows(f.type, c.is)) {
      problems.push(`${where}: "${label}" cannot be ${c.is === 'equal' || c.is === 'notEqual' ? 'compared' : 'ordered'} (${f.type})`);
      ok = false;
      continue;
    }
    // A date-time against a date compares calendar days (see dayOf).
    let left: Ref = ref;
    let pre: Ref | string | undefined = c.otherField !== undefined ? resolve(c.otherField) : undefined;
    if (pre !== undefined && typeof pre !== 'string') {
      if (left.field.type === 'datetime' && pre.field.type === 'date') left = dayOf(left) ?? left;
      else if (left.field.type === 'date' && pre.field.type === 'datetime') pre = dayOf(pre) ?? pre;
    }
    use(left);
    if (c.is === 'filled' || c.is === 'empty') {
      parts.push(c.is === 'filled' ? `NOT ISBLANK(${ref.expr})` : `ISBLANK(${ref.expr})`);
      conds.push({ field: ref.expr, is: c.is, ...(c.field === undefined ? { aggregate: true as const } : {}) });
      continue;
    }
    let right: string;
    let value: string | number | boolean | undefined;
    let currency: string | undefined;
    let other: string | undefined;
    const refs = [left.expr];
    if (c.otherField !== undefined) {
      const g = pre ?? resolve(c.otherField);
      const same = (t: string): string => (t === 'integer' || t === 'decimal' ? 'number' : t);
      if (
        typeof g === 'string' ||
        inputType(g.field.type) === undefined ||
        same(g.field.type) !== same(left.field.type) ||
        (f.type === 'relation' && g.field.target !== f.target)
      ) {
        problems.push(typeof g === 'string' ? `${where}: ${g}` : `${where}: "${label}" and "${c.otherField}" are different kinds of value`);
        ok = false;
        continue;
      }
      use(g);
      refs.push(g.expr);
      right = g.expr;
      other = g.expr;
    } else if (f.type === 'relation') {
      problems.push(`${where}: "${label}" can only be compared with another link field`);
      ok = false;
      continue;
    } else if (c.value !== undefined) {
      const lit = literal(f, c.value, ref.expr);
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
      problems.push(`${where}: say what "${label}" is compared with`);
      ok = false;
      continue;
    }
    const cmp = `${left.expr} ${OP[c.is] ?? '='} ${right}`;
    if (c.sum !== undefined) {
      // A sum over no records is empty and means nothing: it passes the test exactly when zero would
      // ("at most the limit", "equal 0") and fails it otherwise ("covers the total").
      const zeroPasses =
        typeof value === 'number' ? holds(c.is, 0, value) : c.is === 'less' || c.is === 'lessOrEqual' || c.is === 'notEqual';
      const sumPart = zeroPasses ? `(ISBLANK(${ref.expr}) OR (${cmp}))` : `(NOT ISBLANK(${ref.expr}) AND (${cmp}))`;
      const rest = refs.slice(1);
      parts.push(
        rest.length === 0
          ? sumPart
          : mode === 'save'
            ? `(${[...rest.map((x) => `ISBLANK(${x})`), sumPart].join(' OR ')})`
            : `(${[...rest.map((x) => `NOT ISBLANK(${x})`), sumPart].join(' AND ')})`,
      );
    } else
      parts.push(
        mode === 'save'
          ? `(${[...refs.map((x) => `ISBLANK(${x})`), `(${cmp})`].join(' OR ')})`
          : `(${[...refs.map((x) => `NOT ISBLANK(${x})`), `(${cmp})`].join(' AND ')})`,
      );
    conds.push({
      field: ref.expr,
      is: c.is,
      ...(other !== undefined ? { otherField: other } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(currency !== undefined ? { currency } : {}),
      ...(c.field === undefined ? { aggregate: true as const } : {}),
    });
  }
  return ok && parts.length > 0 ? { formula: parts.join(' AND '), conditions: conds } : undefined;
}
