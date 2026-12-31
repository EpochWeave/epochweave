import type { BlueprintFilter } from './blueprint';
import { literal, type RuleField } from './rules';
import type { NamedObject, Setup } from './setup';

const OPS = { equal: 'eq', notEqual: 'neq', greater: 'gt', greaterOrEqual: 'gte', less: 'lt', lessOrEqual: 'lte', oneOf: 'in' } as const;
const SIGNS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;
const UNCOMPARED = new Set(['relation', 'person', 'multiSelect']);

export type FilterValue = string | number | boolean | (string | number)[];

/** A filter with keys: a field compared with a value, or with a day counted from today. */
export interface CompiledFilter {
  readonly path: string;
  readonly field: RuleField;
  readonly op: (typeof OPS)[keyof typeof OPS];
  readonly value: FilterValue | { readonly days: number };
}

export function compileFilters(
  list: readonly BlueprintFilter[] | undefined,
  o: NamedObject,
  setup: Setup,
  where: string,
): CompiledFilter[] {
  return (list ?? []).flatMap((w): CompiledFilter[] => {
    const found = setup.field(o, w.field, where);
    if (!found) return [];
    const { field, path } = found;
    const op = OPS[w.is];
    const refuse = (what: string): [] => {
      setup.problem(where, what);
      return [];
    };
    if (UNCOMPARED.has(field.type)) return refuse(`"${w.field}" cannot be compared with a value (${field.type})`);
    if (w.daysFromToday !== undefined) {
      if (field.type !== 'date' || op === 'in') return refuse(`"${w.field}" is not a date, so it cannot be compared with a day from today`);
      return [{ path, field, op, value: { days: w.daysFromToday } }];
    }
    const given = Array.isArray(w.value) ? w.value : w.value === undefined ? [] : [w.value];
    if (given.length === 0) return refuse(`say what "${w.field}" is compared with`);
    if ((op === 'in') !== Array.isArray(w.value)) return refuse(`"${w.field}": oneOf takes a list, and the other tests one value`);
    const values: (string | number | boolean)[] = [];
    for (const v of given) {
      const made = literal(field, v, path);
      if ('error' in made) return refuse(made.error);
      values.push(made.value);
    }
    if (op === 'in') return [{ path, field, op, value: values.filter((v) => typeof v !== 'boolean') }];
    const [value = ''] = values;
    // A box nobody ticked was never set: "is not ticked" means both.
    if (value === false && (op === 'eq' || op === 'neq')) return [{ path, field, op: op === 'eq' ? 'neq' : 'eq', value: true }];
    return [{ path, field, op, value }];
  });
}

/** The same as a formula on a record, for what decides whether a workflow starts. */
export function filterFormula(filters: readonly CompiledFilter[], record: string): string | undefined {
  if (filters.length === 0) return undefined;
  return filters
    .map(({ path, field, op, value }) => {
      const at = `${record}.${path}`;
      const written = (v: string | number | boolean): string => {
        const made = literal(field, v, at);
        return 'ok' in made ? made.ok : 'NULL';
      };
      if (typeof value === 'object' && !Array.isArray(value))
        return `(NOT ISBLANK(${at}) AND ${at} ${op === 'in' ? '=' : SIGNS[op]} ADDDAYS(today, ${String(value.days)}))`;
      if (Array.isArray(value)) return `(NOT ISBLANK(${at}) AND (${value.map((v) => `${at} = ${written(v)}`).join(' OR ')}))`;
      const test = `${at} ${op === 'in' ? '=' : SIGNS[op]} ${written(value)}`;
      return op === 'neq' ? `(ISBLANK(${at}) OR ${test})` : `(NOT ISBLANK(${at}) AND ${test})`;
    })
    .join(' AND ');
}
