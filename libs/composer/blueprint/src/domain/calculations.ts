import { calculationId, calculationModel, type LinkedSum, type ModelProps } from '@ew/shared/contracts';
import type { BlueprintCalculation } from './blueprint';
import { engineFormula, type FormulaKind } from './formulas';
import { keyOf, sameName } from './keys';
import type { RuleField } from './rules';
import type { NamedObject, Setup } from './setup';

const RESULTS = new Set(['integer', 'decimal', 'money', 'text', 'longText', 'boolean', 'date']);
const ADDED_UP = new Set(['integer', 'decimal', 'money']);
const KIND: Readonly<Record<string, FormulaKind>> = { integer: 'number', decimal: 'number', money: 'money', date: 'date' };
const TEXT_OR_NAME = /"[^"]*"|\[([^\]]+)\](?:\s*(=|<>)\s*"([^"]*)")?/g;

/** The model that works a calculated field out, made as the Builder makes it. */
export function compileCalculation(
  c: BlueprintCalculation,
  o: NamedObject,
  field: RuleField,
  setup: Setup,
): { id: string; props: ModelProps } | undefined {
  const where = `${o.name}, ${field.name}`;
  if (!RESULTS.has(field.type)) {
    setup.problem(where, `a field of this kind cannot be calculated (${field.type})`);
    return undefined;
  }
  let ok = true;
  const refuse = (what: string): string => {
    ok = false;
    setup.problem(where, what);
    return '';
  };

  const own = new Set(o.fields.map((f) => f.key));
  const sums: Record<string, LinkedSum> = {};
  const called = new Map<string, string>();
  for (const s of c.sums ?? []) {
    const of = setup.object(s.of, where);
    const via = of && setup.linkBetween(of, o, where);
    const added = of && s.field !== undefined ? setup.fieldNamed(of, s.field) : undefined;
    if (!of || !via) {
      ok = false;
      continue;
    }
    if (s.field !== undefined && (!added || !ADDED_UP.has(added.type))) {
      refuse(`${of.name} has no number or money field "${s.field}" to add up`);
      continue;
    }
    const by = s.only && setup.fieldNamed(of, s.only.field);
    if (s.only && !by) refuse(`${of.name} has no field "${s.only.field}"`);
    const values = (s.only?.values ?? []).map(
      (v) =>
        by?.options.find((x) => sameName(x.label, v) || x.id === v)?.id ??
        refuse(`"${v}" is not one of the choices of ${by?.name ?? 'it'}`),
    );
    let key = keyOf(s.name) || 'sum';
    while (own.has(key) || key in sums) key = `${key}Sum`;
    called.set(keyOf(s.name, 200), key);
    sums[key] = {
      measure: added ? 'sum' : 'count',
      object: of.key,
      via: via.key,
      ...(added ? { field: added.key } : {}),
      ...(by ? { only: { field: by.key, values } } : {}),
    };
  }

  const written = c.formula.replace(TEXT_OR_NAME, (all, name?: string, compared?: string, text?: string) => {
    if (name === undefined) return all;
    const sum = called.get(keyOf(name, 200));
    const f = sum === undefined ? setup.fieldNamed(o, name) : undefined;
    const key = sum ?? f?.key;
    if (key === undefined)
      return refuse(`${o.name} has no field "${name}"${name.includes('.') ? '; copy it into a field of its own first' : ''}`);
    if (key === field.key) return refuse('it cannot be worked out from itself');
    if (compared === undefined) return key;
    // A choice is kept by its key, not by the words people see.
    const choice = f?.options.find((x) => sameName(x.label, text ?? ''))?.id ?? text ?? '';
    return `${key} ${compared} "${choice}"`;
  });
  if (!ok) return undefined;
  const kinds = new Map([
    ...o.fields.map((f): [string, FormulaKind] => [f.key, KIND[f.type] ?? 'other']),
    ...Object.entries(sums).map(([key, s]): [string, FormulaKind] => [
      key,
      KIND[setup.byKey(s.object)?.fields.find((f) => f.key === s.field)?.type ?? 'integer'] ?? 'number',
    ]),
  ]);
  const formula = engineFormula(written, kinds, {
    kind: KIND[field.type] ?? 'other',
    currency: field.currency,
    emptyDates: c.emptyIsZero === true,
  });
  return {
    id: calculationId(o.key, field.key),
    props: calculationModel(
      {
        field: field.key,
        formula,
        sums,
        empty: c.emptyIsZero === true ? 'zero' : 'blank',
        round: field.type === 'money' || field.type === 'decimal',
      },
      o.key,
      field.name,
      setup.fieldsOf,
    ),
  };
}
