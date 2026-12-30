import { ME, type FieldType, type ViewProps } from '@ew/shared/contracts';
import type { FieldInfo, WorkspaceMeta } from '../../../shared/metadata/metadata';

/** A filter condition as people pick it; turned into the API's filter by `toApiFilter`. */
export type Condition =
  | 'contains'
  | 'notContains'
  | 'is'
  | 'isNot'
  | 'moreThan'
  | 'atLeast'
  | 'lessThan'
  | 'atMost'
  | 'before'
  | 'after'
  | 'onOrAfter'
  | 'anyOf'
  | 'noneOf'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'isYes'
  | 'isNo';

/** What a filter can hold when its own condition does not. */
export type ViewCondition = Omit<ViewFilter, 'or'>;

export interface ViewFilter {
  /** It also lets through what meets any of these. */
  readonly or?: readonly ViewCondition[];
  readonly field: string;
  readonly condition: Condition;
  /** Text for typed values; a list for any-of and none-of. Unused by empty, yes and no. */
  readonly value?: string | readonly string[];
}

export interface ViewSort {
  readonly field: string;
  readonly direction: 'asc' | 'desc';
}

export interface ViewColumn {
  readonly field: string;
  readonly width?: number;
  readonly hidden?: boolean;
}

export type ViewKind = 'table' | 'kanban' | 'calendar';

/** Everything a view keeps, in the shape the screens work with. */
export interface ViewState {
  readonly name: string;
  readonly kind: ViewKind;
  readonly filters: readonly ViewFilter[];
  readonly sorts: readonly ViewSort[];
  readonly columns: readonly ViewColumn[];
  readonly groupBy?: string | undefined;
  /** Calendar: the date that puts a record on a day, and the date of its last day. */
  readonly dateField?: string | undefined;
  readonly endField?: string | undefined;
  readonly compact?: boolean | undefined;
}

const TEXT: readonly Condition[] = ['contains', 'notContains', 'is', 'isNot', 'isEmpty', 'isNotEmpty'];
const CONTACT: readonly Condition[] = ['contains', 'notContains', 'isEmpty', 'isNotEmpty'];
const NUMBER: readonly Condition[] = ['is', 'isNot', 'moreThan', 'atLeast', 'lessThan', 'atMost', 'isEmpty', 'isNotEmpty'];
const DATE: readonly Condition[] = ['is', 'before', 'after', 'onOrAfter', 'isEmpty', 'isNotEmpty'];
const CHOICE: readonly Condition[] = ['anyOf', 'noneOf', 'isEmpty', 'isNotEmpty'];

/** The conditions offered for each field type (docs/specs/views.md §2). */
export const CONDITIONS: Readonly<Record<FieldType, readonly Condition[]>> = {
  text: TEXT,
  longText: TEXT,
  email: CONTACT,
  phone: CONTACT,
  url: CONTACT,
  integer: NUMBER,
  decimal: NUMBER,
  money: NUMBER,
  date: DATE,
  datetime: DATE,
  select: CHOICE,
  status: CHOICE,
  relation: CHOICE,
  person: CHOICE,
  multiSelect: ['anyOf', 'isEmpty', 'isNotEmpty'],
  boolean: ['isYes', 'isNo'],
  json: ['isEmpty', 'isNotEmpty'],
  file: ['isEmpty', 'isNotEmpty'],
  image: ['isEmpty', 'isNotEmpty'],
};

export const CONDITION_LABEL: Readonly<Record<Condition, string>> = {
  contains: 'contains',
  notContains: 'doesn’t contain',
  is: 'is',
  isNot: 'is not',
  moreThan: 'is more than',
  atLeast: 'is at least',
  lessThan: 'is less than',
  atMost: 'is at most',
  before: 'is before',
  after: 'is after',
  onOrAfter: 'is on or after',
  anyOf: 'is any of',
  noneOf: 'is none of',
  isEmpty: 'is empty',
  isNotEmpty: 'is not empty',
  isYes: 'is yes',
  isNo: 'is no',
};

/** Conditions that need no value: they apply as soon as they are picked. */
export const NO_VALUE: ReadonlySet<Condition> = new Set(['isEmpty', 'isNotEmpty', 'isYes', 'isNo']);

/** A filter's value as a list (empty for typed values). */
export function valueList(v: ViewFilter['value']): readonly string[] {
  return typeof v === 'string' || v === undefined ? [] : v;
}

export function hasValue(f: ViewCondition): boolean {
  if (NO_VALUE.has(f.condition)) return true;
  return typeof f.value === 'string' ? f.value.trim() !== '' : valueList(f.value).length > 0;
}

/** A filter with only the conditions that are complete; none when no condition is. */
export function settled(f: ViewFilter): ViewFilter | undefined {
  const { or = [], ...own } = f;
  const [first, ...rest] = [own, ...or].filter(hasValue);
  return first && { ...first, ...(rest.length > 0 ? { or: rest } : {}) };
}

type ApiCondition = {
  field: string;
  op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'notContains' | 'in' | 'notIn' | 'isNull';
  value?: unknown;
};

export type ApiFilter = ApiCondition & { or?: ApiCondition[] };

/** The API filters for a view's conditions; incomplete ones are left out. */
export function toApiFilter(filters: readonly ViewFilter[], fieldType: (field: string) => FieldType | undefined): ApiFilter[] {
  return filters.flatMap((f) => {
    const { or = [], ...own } = f;
    const [first, ...rest] = toConditions([own, ...or].filter(hasValue), fieldType);
    return first ? [{ ...first, ...(rest.length > 0 ? { or: rest } : {}) }] : [];
  });
}

function toConditions(filters: readonly ViewCondition[], fieldType: (field: string) => FieldType | undefined): ApiCondition[] {
  const out: ApiCondition[] = [];
  for (const f of filters) {
    const type = fieldType(f.field);
    const one = typeof f.value === 'string' ? f.value.trim() : '';
    const list = [...valueList(f.value)];
    const typed = type === 'integer' ? Number(one) : one.replace(/,/g, '');
    switch (f.condition) {
      case 'contains':
        out.push({ field: f.field, op: 'contains', value: one });
        break;
      case 'notContains':
        out.push({ field: f.field, op: 'notContains', value: one });
        break;
      case 'is':
        out.push({ field: f.field, op: 'eq', value: type === 'text' || type === 'longText' ? one : typed });
        break;
      case 'isNot':
        out.push({ field: f.field, op: 'neq', value: type === 'text' || type === 'longText' ? one : typed });
        break;
      case 'atLeast':
      case 'onOrAfter':
        out.push({ field: f.field, op: 'gte', value: typed });
        break;
      case 'atMost':
        out.push({ field: f.field, op: 'lte', value: typed });
        break;
      case 'moreThan':
      case 'after':
        out.push({ field: f.field, op: 'gt', value: typed });
        break;
      case 'lessThan':
      case 'before':
        out.push({ field: f.field, op: 'lt', value: typed });
        break;
      case 'anyOf':
        out.push({ field: f.field, op: type === 'multiSelect' ? 'contains' : 'in', value: list });
        break;
      case 'noneOf':
        out.push({ field: f.field, op: 'notIn', value: list });
        break;
      case 'isEmpty':
        out.push({ field: f.field, op: 'isNull', value: true });
        break;
      case 'isNotEmpty':
        out.push({ field: f.field, op: 'isNull', value: false });
        break;
      case 'isYes':
        out.push({ field: f.field, op: 'eq', value: true });
        break;
      case 'isNo':
        // An empty checkbox is not ticked: "no" is anything but yes.
        out.push({ field: f.field, op: 'neq', value: true });
        break;
    }
  }
  return out;
}

/** Each filter a view can store, so that none is read as another. A yes or no and an empty value are read before. */
const API_TO_CONDITION: Readonly<Record<Exclude<NonNullable<ViewProps['filter']>[number]['op'], 'isNull'>, Condition>> = {
  contains: 'contains',
  notContains: 'notContains',
  eq: 'is',
  neq: 'isNot',
  gt: 'moreThan',
  gte: 'atLeast',
  lte: 'atMost',
  lt: 'lessThan',
  in: 'anyOf',
  notIn: 'noneOf',
};
const ON_DATES: Readonly<Record<string, Condition>> = { gt: 'after', gte: 'onOrAfter', lt: 'before' };

/** A view's stored props as screen state; a missing view gives the object's default. */
export function fromProps(meta: WorkspaceMeta, object: string, props: ViewProps | undefined): ViewState {
  const plural = meta.object(object)?.props.labelPlural ?? 'records';
  if (!props) return defaultView(meta, object);
  const typeOf = (k: string): FieldType | undefined => meta.field(object, k)?.props.type;
  const conditionOf = (f: Omit<NonNullable<ViewProps['filter']>[number], 'or'>): ViewCondition => {
    const type = typeOf(f.field);
    if (f.op === 'isNull') return { field: f.field, condition: f.value === false ? 'isNotEmpty' : 'isEmpty' };
    // A checkbox is yes when it equals true or is not false; anything else means no (empty included).
    if (type === 'boolean') return { field: f.field, condition: (f.op === 'neq') !== (f.value === true) ? 'isYes' : 'isNo' };
    let condition = API_TO_CONDITION[f.op];
    if (type === 'date' || type === 'datetime') condition = ON_DATES[f.op] ?? condition;
    if (type === 'multiSelect' && f.op === 'contains') condition = 'anyOf';
    // One of several choices is a choice of one, so that it reads by its label.
    if (type === 'select' || type === 'status') condition = f.op === 'eq' ? 'anyOf' : f.op === 'neq' ? 'noneOf' : condition;
    const value = Array.isArray(f.value)
      ? f.value.map(String)
      : condition === 'anyOf' || condition === 'noneOf'
        ? [String(f.value)]
        : typeof f.value === 'string' || typeof f.value === 'number'
          ? String(f.value)
          : '';
    return { field: f.field, condition, value };
  };
  const filters: ViewFilter[] = (props.filter ?? []).map(({ or, ...f }) => ({
    ...conditionOf(f),
    ...(or ? { or: or.map(conditionOf) } : {}),
  }));
  const listed = props.elements.filter((e) => e.field !== undefined).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const shown = new Set(listed.map((e) => e.field));
  const columns: ViewColumn[] = [
    ...listed.map((e) => ({
      field: e.field ?? '',
      ...(e.width !== undefined ? { width: e.width } : {}),
      ...(e.hidden === true ? { hidden: true } : {}),
    })),
    // Fields added after the view was saved appear at the end, hidden.
    ...meta
      .fields(object)
      .filter((f) => !shown.has(f.props.key))
      .map((f) => ({ field: f.props.key, hidden: true })),
  ].filter((c) => meta.field(object, c.field)?.props.hidden !== true);
  return {
    name: props.name || `All ${plural.toLowerCase()}`,
    kind: kindOf(props),
    filters,
    sorts: (props.sort ?? []).map((s) => ({ field: s.field, direction: s.direction })),
    columns,
    groupBy: props.groupBy,
    dateField: props.dateField,
    endField: props.endField,
    compact: props.compact,
  };
}

/** "All <plural>": every visible field, name first. */
export function defaultView(meta: WorkspaceMeta, object: string): ViewState {
  const shown = new Set(meta.listColumns(object).map((f) => f.props.key));
  const ordered: FieldInfo[] = [...meta.listColumns(object), ...meta.fields(object).filter((f) => !shown.has(f.props.key))];
  return {
    name: `All ${(meta.object(object)?.props.labelPlural ?? 'records').toLowerCase()}`,
    kind: 'table',
    filters: [],
    sorts: [],
    columns: ordered.map((f) => ({ field: f.props.key, ...(shown.has(f.props.key) ? {} : { hidden: true }) })),
  };
}

/** Screen state as view props to store. */
export function toProps(object: string, s: ViewState, fieldType: (field: string) => FieldType | undefined): ViewProps {
  const kept = (f: ApiCondition) => ({ field: f.field, op: f.op, value: f.value ?? null });
  const filter = toApiFilter(s.filters, fieldType).map(({ or, ...f }) => ({ ...kept(f), ...(or ? { or: or.map(kept) } : {}) }));
  return {
    object,
    name: s.name,
    kind: s.kind,
    elements: s.columns.map((c, i) => ({
      id: c.field,
      field: c.field,
      position: i,
      ...(c.width !== undefined ? { width: c.width } : {}),
      ...(c.hidden === true ? { hidden: true } : {}),
    })),
    ...(s.sorts.length > 0 ? { sort: s.sorts.map((x) => ({ field: x.field, direction: x.direction })) } : {}),
    ...(filter.length > 0 ? { filter } : {}),
    ...(s.groupBy !== undefined ? { groupBy: s.groupBy } : {}),
    ...(s.dateField !== undefined ? { dateField: s.dateField } : {}),
    ...(s.endField !== undefined ? { endField: s.endField } : {}),
    ...(s.compact === true ? { compact: true } : {}),
  };
}

/** Whether two states would store the same view. */
export function sameView(a: ViewState, b: ViewState): boolean {
  const norm = (s: ViewState): string =>
    JSON.stringify([
      s.name,
      s.kind,
      s.filters.flatMap((f) => settled(f) ?? []),
      s.sorts,
      s.columns,
      s.groupBy ?? null,
      s.dateField ?? null,
      s.endField ?? null,
      s.compact === true,
    ]);
  return norm(a) === norm(b);
}

/**
 * Values a new record gets from the filters you are looking at, so it appears in the list you
 * add it from: "Stage is any of Open" gives Stage = Open. Status fields are left to their flow.
 */
export function prefillFromFilters(
  filters: readonly ViewFilter[],
  field: (key: string) => FieldInfo | undefined,
  me?: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of filters) {
    // One of several things may hold, so none is known.
    if (f.or) continue;
    const info = field(f.field);
    if (!info || !hasValue(f) || info.props.type === 'status') continue;
    const list = valueList(f.value);
    if (info.props.type === 'person') {
      const who = f.condition === 'anyOf' && list.length === 1 ? (list[0] === ME ? me : list[0]) : undefined;
      if (who !== undefined) out[f.field] = who;
    } else if (f.condition === 'anyOf' && list.length === 1) out[f.field] = info.props.type === 'multiSelect' ? [...list] : list[0];
    else if (f.condition === 'is' && typeof f.value === 'string') out[f.field] = f.value;
    else if (f.condition === 'isYes') out[f.field] = true;
    else if (f.condition === 'isNo') out[f.field] = false;
  }
  return out;
}

/** A view's kind on screen; kinds that are not drawn yet show as a table. */
export const kindOf = (props: Pick<ViewProps, 'kind'> | undefined): ViewKind =>
  props?.kind === 'kanban' || props?.kind === 'calendar' ? props.kind : 'table';

/** Dates that can put a record on a calendar. */
export const calendarFields = (meta: WorkspaceMeta, object: string): FieldInfo[] =>
  meta.fields(object).filter((f) => f.props.type === 'date' || f.props.type === 'datetime');

/** A view's kind, with the fields that kind is drawn from. */
export type KindChoice = Pick<ViewState, 'kind' | 'groupBy' | 'dateField' | 'endField'>;

/** Whether it names the field its kind cannot be drawn without. */
export const isComplete = (c: KindChoice): boolean => c.kind === 'table' || (c.kind === 'kanban' ? c.groupBy : c.dateField) !== undefined;

/** Only what its kind uses. */
export function keptBy(c: KindChoice): KindChoice {
  return {
    kind: c.kind,
    ...(c.groupBy !== undefined ? { groupBy: c.groupBy } : {}),
    ...(c.kind === 'calendar' && c.dateField !== undefined ? { dateField: c.dateField } : {}),
    ...(c.kind === 'calendar' && c.endField !== undefined && c.endField !== c.dateField ? { endField: c.endField } : {}),
  };
}

/** What to start with when a view becomes this kind: the fields it had, else the first that can. */
export function forKind(meta: WorkspaceMeta, object: string, kind: ViewKind, now: Omit<KindChoice, 'kind'>): KindChoice {
  return {
    ...now,
    kind,
    groupBy: now.groupBy ?? (kind === 'table' ? undefined : groupableFields(meta, object)[0]?.props.key),
    dateField: now.dateField ?? calendarFields(meta, object)[0]?.props.key,
  };
}

/** Fields a table can group by, and a kanban can make columns from. */
export function groupableFields(meta: WorkspaceMeta, object: string): FieldInfo[] {
  // Stages first: a board of a record with stages is usually a board of its stages.
  const all = meta.fields(object).filter((f) => f.props.type === 'select' || f.props.type === 'status');
  return [...all.filter((f) => f.props.type === 'status'), ...all.filter((f) => f.props.type !== 'status')];
}
