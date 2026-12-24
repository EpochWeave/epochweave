import { FIELD_ENGINE_TYPE, type FieldProps } from './metadata';

/** An engine type in JSON form ("text", "money", { list: ... }, { record: {...} }). */
export type EngineType = string | { list: EngineType } | { record: Record<string, EngineType> };

/** The type of a record of an object as formulas see it: its id and every field formulas can read. */
export function recordEngineType(fields: readonly Pick<FieldProps, 'key' | 'type'>[]): EngineType {
  // Every record has its id and version (the version a change or delete gives back).
  const record: Record<string, EngineType> = { id: 'text', version: 'number' };
  for (const f of fields) {
    const t = FIELD_ENGINE_TYPE[f.type] as EngineType | undefined;
    if (t !== undefined) record[f.key] = t;
  }
  return { record };
}

/** What an approval step gives later steps. */
export const APPROVAL_OUTPUT_TYPE: EngineType = { record: { decision: 'text', comment: 'text', decidedBy: 'text' } };

export const FORM_FIELD_ENGINE_TYPE: Readonly<Record<'text' | 'number' | 'money' | 'bool' | 'date', EngineType>> = {
  text: 'text',
  number: 'number',
  money: 'money',
  bool: 'bool',
  date: 'date',
};

/**
 * A one-value calculation model that evaluates `formula` with the given variables as inputs.
 * The engine type-checks it (model.check) and evaluates it (model.evaluate); the value's name
 * never collides with a variable.
 */
export function expressionModel(
  formula: string,
  variables: Readonly<Record<string, EngineType>>,
): { model: { elements: Record<string, unknown>[] }; output: string } {
  let output = 'expressionResult';
  while (output in variables) output = `${output}X`;
  return {
    output,
    model: {
      elements: [
        ...Object.entries(variables).map(([name, type]) => ({ kind: 'input', name, type })),
        { kind: 'value', name: output, formula },
      ],
    },
  };
}

export function sameEngineType(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
