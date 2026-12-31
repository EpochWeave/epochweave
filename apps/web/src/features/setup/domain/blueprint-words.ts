import type { BlueprintCondition, BlueprintField, BlueprintRule } from '@ew/composer/blueprint';

/** Field types people can pick, with the words they use. */
export const FIELD_TYPE_LABEL: Readonly<Record<BlueprintField['type'], string>> = {
  text: 'Text',
  longText: 'Long text',
  integer: 'Whole number',
  decimal: 'Number',
  money: 'Money',
  boolean: 'Yes or no',
  date: 'Date',
  datetime: 'Date and time',
  select: 'One choice',
  multiSelect: 'Several choices',
  email: 'Email',
  phone: 'Phone',
  url: 'Link',
  relation: 'Link to a record',
  person: 'Person',
  image: 'Photo',
  file: 'File',
};

/** What the composer suggests doing with a blueprint record: make it, or add to one that exists. */
export type Decision = { action: 'create' } | { action: 'reuse'; object: string };

export interface Match {
  readonly name: string;
  readonly suggestion: Decision;
  readonly reason: string;
  readonly candidates: readonly { object: string; label: string; score: number; sharedFields: readonly string[] }[];
}

/** The tests of a condition, in the words people use. */
export const TEST_LABEL: Readonly<Record<BlueprintCondition['is'], string>> = {
  filled: 'is filled in',
  empty: 'is empty',
  equal: 'is',
  notEqual: 'is not',
  greater: 'is more than',
  greaterOrEqual: 'is at least',
  less: 'is less than',
  lessOrEqual: 'is at most',
};

/** What a condition is about, in words: a field, or a count or sum of other records. */
export function subjectOf(c: BlueprintCondition): string {
  if (c.count) return `the number of ${c.count.of}`;
  if (c.sum) return `the sum of ${c.sum.of} ${c.sum.field}`;
  return c.field ?? '…';
}

/** A rule in words, for lists and previews: "Before Collect: Paid is at least Total". */
export function ruleText(r: BlueprintRule): string {
  const side = (c: BlueprintCondition): string =>
    `${subjectOf(c)} ${TEST_LABEL[c.is]}${c.is === 'filled' || c.is === 'empty' ? '' : ` ${c.otherField ?? (c.value === undefined ? '…' : String(c.value))}`}`;
  const conds = r.conditions.map(side).join(' and ');
  const when = (r.when ?? []).map(side).join(' and ');
  return `${r.move !== undefined ? `Before ${r.move}` : 'On every save'}${when ? `, when ${when}` : ''}: ${conds}`;
}
