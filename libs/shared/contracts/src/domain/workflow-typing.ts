import { FIELD_ENGINE_TYPE, type AiQuestion, type FieldProps } from './metadata';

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

/** What a share step among people gives later steps; among the records of a list it gives the record. */
export const SHARE_OUTPUT_TYPE: EngineType = { record: { person: 'text' } };

export const FORM_FIELD_ENGINE_TYPE: Readonly<Record<'text' | 'number' | 'money' | 'bool' | 'date', EngineType>> = {
  text: 'text',
  number: 'number',
  money: 'money',
  bool: 'bool',
  date: 'date',
};

/** What an AI step gives later steps: its text, or an answer to each question (a choice by its id). */
export function aiOutputType(questions: readonly AiQuestion[] | undefined): EngineType {
  if (!questions) return { record: { text: 'text' } };
  return { record: Object.fromEntries(questions.map((q) => [q.key, q.type === 'choice' ? 'text' : FORM_FIELD_ENGINE_TYPE[q.type]])) };
}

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

type LinkFields = (object: string) => readonly Pick<FieldProps, 'key' | 'type' | 'target'>[];

/** A linked record a formula reads: "record.customer" of `record.customer.phone`. */
export interface LinkedRead {
  readonly name: string;
  /** The variable the link is on; a read of a link further on has the name of the read before it. */
  readonly from: string;
  readonly link: string;
  readonly object: string;
}

/** A link of a link of a link: far enough for people, and few enough reads for a step. */
export const MAX_LINKS = 3;
const TEXT_OR_PATH = /"(?:[^"\\]|\\.)*"|(?<![\w.])[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+/g;
const PARAMETERS = /(?:\(([^()]*)\)|([A-Za-z_]\w*))\s*=>/g;

/**
 * A formula with the linked records it reads as variables of their own. A link holds the id of a
 * record, so `record.customer.phone` cannot be read from `record`: it becomes
 * `record__customer.phone`, and `reads` says where `record__customer` comes from, in the order to
 * read them. `record.customer` alone stays the id.
 */
export function linkedReads(
  formula: string,
  objects: Readonly<Record<string, string>>,
  fieldsOf: LinkFields,
): { formula: string; reads: LinkedRead[] } {
  const reads = new Map<string, LinkedRead>();
  // What a function calls its item hides a variable of the same name.
  const hidden = new Set([...formula.matchAll(PARAMETERS)].flatMap((m) => (m[1] ?? m[2] ?? '').split(',').map((n) => n.trim())));
  const rewritten = formula.replace(TEXT_OR_PATH, (path) => {
    const [root = '', ...parts] = path.split('.');
    let object = path.startsWith('"') || hidden.has(root) || !Object.hasOwn(objects, root) ? undefined : objects[root];
    let name = root;
    let at = 0;
    for (; object !== undefined && at < Math.min(parts.length - 1, MAX_LINKS); at++) {
      const link = parts[at] ?? '';
      const target = fieldsOf(object).find((f) => f.key === link && f.type === 'relation')?.target;
      if (target === undefined) break;
      const next = `${name}__${link}`;
      reads.set(next, { name: next, from: name, link, object: target });
      name = next;
      object = target;
    }
    return at === 0 ? path : [name, ...parts.slice(at)].join('.');
  });
  return { formula: rewritten, reads: [...reads.values()] };
}

/** The parts of a recordGroups step that decide what it gives later steps. */
export interface GroupsStepShape {
  readonly object: string;
  readonly groupBy: readonly { readonly field: string; readonly as: string }[];
  readonly sums: readonly string[];
}

type FieldsOf = (object: string) => readonly Pick<FieldProps, 'key' | 'type' | 'target'>[];

/**
 * What a recordGroups step gives later steps: a list of records with each group value (named by
 * its `as`), each sum (named by its field) and `count`. Problems name what does not exist or
 * cannot be added up; with any problem there is no type.
 */
export function groupsOutputType(fieldsOf: FieldsOf, step: GroupsStepShape): { type?: EngineType; problems: string[] } {
  const problems: string[] = [];
  const record: Record<string, EngineType> = {};
  const name = (key: string, t: EngineType): void => {
    if (key === 'count' || key in record) problems.push(`"${key}" is used twice; give each value its own name`);
    else record[key] = t;
  };
  const own = fieldsOf(step.object);
  for (const g of step.groupBy) {
    const [first = '', second] = g.field.split('.');
    let f = own.find((x) => x.key === first);
    if (f && second !== undefined) {
      if (f.type !== 'relation' || f.target === undefined) {
        problems.push(`"${first}" is not a relation, so "${g.field}" cannot be read`);
        continue;
      }
      f = fieldsOf(f.target).find((x) => x.key === second);
    }
    const t = f ? (FIELD_ENGINE_TYPE[f.type] as EngineType | undefined) : undefined;
    if (!f) problems.push(`groups by "${g.field}", which does not exist`);
    else if (typeof t !== 'string') problems.push(`"${g.field}" cannot be grouped by`);
    else name(g.as, t);
  }
  for (const s of step.sums) {
    const f = own.find((x) => x.key === s);
    if (!f) problems.push(`adds up "${s}", which does not exist`);
    else if (!['integer', 'decimal', 'money'].includes(f.type)) problems.push(`"${s}" is not a number or money field`);
    else name(s, FIELD_ENGINE_TYPE[f.type] as EngineType);
  }
  record['count'] = 'number';
  return problems.length > 0 ? { problems } : { type: { list: { record } }, problems };
}
