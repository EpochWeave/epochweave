import { calculationId, FIELD_ENGINE_TYPE, readCalculation, type Calculation, type LinkedSum, type ModelProps } from '@ew/shared/contracts';
import { defineField, keyFromLabel, type ChangeOp } from '../../../shared/metadata/changes';
import type { Choice } from '../../../shared/metadata/documents';
import { flowStates, type Component, type FieldInfo, type WorkspaceMeta } from '../../../shared/metadata/metadata';

/** What calculations.try answers. */
export interface TriedCalculation {
  readonly problems: readonly {
    readonly message: string;
    readonly start?: number;
    readonly end?: number;
    readonly instead?: string;
  }[];
  readonly type?: FieldInfo['props']['type'];
  readonly field?: FieldInfo['props'];
  readonly model?: { readonly id: string; readonly props: ModelProps };
  readonly example?: { readonly result?: unknown; readonly used?: Readonly<Record<string, unknown>>; readonly problem?: string };
}

/** How far the existing records of an object are (calculations.status). */
export interface CalculationProgress {
  readonly object: string;
  readonly done: number;
  readonly total: number | null;
  readonly running: boolean;
  readonly failed: number;
  readonly error: string | null;
}

/** Functions worth offering, with what to put between their brackets. */
export const FORMULA_HELP: readonly Choice[] = [
  { value: 'IF(, , )', label: 'IF(question, when yes, when no)' },
  { value: 'MAX(, )', label: 'MAX(a, b): the larger' },
  { value: 'MIN(, )', label: 'MIN(a, b): the smaller' },
  { value: 'ROUND(, 1)', label: 'ROUND(amount, 1): to whole numbers' },
  { value: 'ABS()', label: 'ABS(number): without its minus' },
  { value: 'DAYS(, )', label: 'DAYS(from, to): days between two dates' },
  { value: 'ADDDAYS(, )', label: 'ADDDAYS(date, days): a later date' },
  { value: 'ISBLANK()', label: 'ISBLANK(field): whether it is empty' },
];

/** The model behind a field made here, when the editor can show it. */
export function calculationOf(
  meta: WorkspaceMeta,
  f: FieldInfo,
): { readonly model: Component; readonly calculation: Calculation } | undefined {
  const model = meta.component(calculationId(f.props.object, f.props.key));
  if (model?.definedBy !== 'tenant' || f.definedBy !== 'tenant') return undefined;
  const calculation = readCalculation(model.props);
  return calculation?.field === f.props.key ? { model, calculation } : undefined;
}

/** A key for a new field that no field of the object has. */
export function freeKey(meta: WorkspaceMeta, object: string, label: string): string {
  const base = keyFromLabel(label) || 'result';
  let key = base;
  for (let n = 2; meta.field(object, key); n += 1) key = `${base.slice(0, 37)}${String(n)}`;
  return key;
}

/** The record's own fields a formula can use. */
export const fieldChoices = (meta: WorkspaceMeta, object: string, result: string): Choice[] =>
  meta
    .fields(object)
    .filter((f) => f.props.key !== result && f.props.type !== 'relation' && typeof FIELD_ENGINE_TYPE[f.props.type] === 'string')
    .map((f) => ({ value: f.props.key, label: f.props.label }));

/** The fields of the record that this one is part of: a line can use the days of its order. */
export const wholeChoices = (meta: WorkspaceMeta, object: string): Choice[] =>
  meta
    .allFields(object)
    .filter((f) => f.props.type === 'relation' && f.props.parent === true)
    .flatMap((link) =>
      fieldChoices(meta, link.props.target ?? '', '').map((c) => ({
        value: `${link.props.key}.${c.value}`,
        label: `${link.props.label}: ${c.label}`,
      })),
    );

/** The field a name in a formula stands for: "qty", or "order.day" of the record it is part of. */
export function fieldInFormula(meta: WorkspaceMeta, object: string, name: string): FieldInfo | undefined {
  const [first = '', second] = name.split('.');
  const f = meta.field(object, first);
  return second === undefined ? f : meta.field(f?.props.target ?? '', second);
}

/** The records that link to this one, by the field that links them. */
export function linkedChoices(meta: WorkspaceMeta, object: string): (Choice & { readonly object: string; readonly via: string })[] {
  const links = [...meta.children(object), ...meta.linking(object)];
  return links.map(({ object: o, via }) => ({
    value: via.id,
    // Two links between the same objects need telling apart.
    label: links.filter((l) => l.object.id === o.id).length > 1 ? `${o.props.labelPlural} (${via.props.label})` : o.props.labelPlural,
    object: o.props.key,
    via: via.props.key,
  }));
}

const SUMMED: ReadonlySet<string> = new Set(['money', 'decimal', 'integer']);
export const amountChoices = (meta: WorkspaceMeta, object: string): Choice[] =>
  meta
    .fields(object)
    .filter((f) => SUMMED.has(f.props.type))
    .map((f) => ({ value: f.props.key, label: f.props.label }));

/** The stages the linked records can be in, to count only some. */
export function stageChoices(
  meta: WorkspaceMeta,
  object: string,
): { readonly field: string; readonly stages: readonly Choice[] } | undefined {
  const flow = meta.flows(object)[0];
  return flow && { field: flow.props.field, stages: flowStates(flow).map((s) => ({ value: s.key, label: s.label })) };
}

/** "Invoices: Total, added up, only Sent". */
export function sumLabel(meta: WorkspaceMeta, s: LinkedSum): string {
  const many = meta.object(s.object)?.props.labelPlural ?? s.object;
  const what =
    s.measure === 'count' ? `Number of ${many}` : `${many}: ${meta.field(s.object, s.field ?? '')?.props.label ?? 'total'}, added up`;
  const stages = stageChoices(meta, s.object)?.stages ?? [];
  const only = (s.only?.values ?? []).map((v) => stages.find((x) => x.value === v)?.label ?? v);
  return only.length > 0 ? `${what}, only ${only.join(' or ')}` : what;
}

/** A name for a sum that neither a field nor another sum has. */
export function sumName(meta: WorkspaceMeta, object: string, s: LinkedSum, taken: readonly string[]): string {
  const many = meta.object(s.object)?.props.labelPlural ?? '';
  const base =
    keyFromLabel(`${many} ${s.measure === 'count' ? 'count' : (meta.field(s.object, s.field ?? '')?.props.label ?? 'total')}`) || 'sum';
  let name = base;
  for (let n = 2; taken.includes(name) || meta.field(object, name); n += 1) name = `${base.slice(0, 37)}${String(n)}`;
  return name;
}

/** The change that saves a calculation: its field and its model together. */
export function saveCalculation(tried: TriedCalculation, label: string): ChangeOp[] {
  const { field, model } = tried;
  if (!field || !model) return [];
  return [
    defineField(field.object, { ...field, label }),
    { op: 'upsertEntry', entry: { op: 'define', id: model.id, type: 'model', props: { ...model.props } } },
  ];
}
