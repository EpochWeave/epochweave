import type { LayoutElement } from '@ew/shared/contracts';
import type { FieldInfo, WorkspaceMeta } from '../../../shared/metadata/metadata';

/** Columns a list of linked records has room for. */
const SHOWN = 4;

/** The link field of another object that points at this one: the block's own, else the first. */
export function linkOf(meta: WorkspaceMeta, other: string, to: string, via?: string): FieldInfo | undefined {
  return via !== undefined
    ? meta.field(other, via)
    : meta.allFields(other).find((f) => f.props.type === 'relation' && f.props.target === to);
}

/** The part-of object that holds a document's lines: the one with money (or the block's own). */
export function linesObject(meta: WorkspaceMeta, objectKey: string, element: LayoutElement) {
  const kids = meta.children(objectKey);
  const pick =
    element.object !== undefined
      ? kids.find((k) => k.object.props.key === element.object)
      : (kids.find((k) => meta.fields(k.object.props.key).some((f) => f.props.type === 'money')) ?? kids[0]);
  return pick;
}

/** The money fields worked out from others, such as a line's amount: the figures of a record worth adding up. */
const workedOut = (meta: WorkspaceMeta, object: string): FieldInfo[] => {
  const calculated = meta.calculatedFields(object);
  return meta.fields(object).filter((f) => f.props.type === 'money' && calculated.has(f.props.key));
};

/**
 * The money columns a total makes sense of. Where the object works out amounts, only those: a price beside a
 * quantity adds up to nothing.
 */
export function totalColumns(meta: WorkspaceMeta, object: string, columns: readonly FieldInfo[]): FieldInfo[] {
  const worked = workedOut(meta, object);
  return columns.filter((f) => f.props.type === 'money' && (worked.length === 0 || worked.some((w) => w.id === f.id)));
}

/** The columns of the records linked to this one that a block lists. */
export function relatedColumns(meta: WorkspaceMeta, element: LayoutElement, via: FieldInfo | undefined): FieldInfo[] {
  const other = element.object ?? '';
  const columns = (element.columns ?? meta.listColumns(other).map((f) => f.props.key))
    .map((k) => meta.field(other, k))
    .filter((f): f is FieldInfo => f !== undefined && f.props.key !== via?.props.key);
  const shown = columns.slice(0, SHOWN);
  // Left to itself, the list ends with what the record comes to.
  const amount = element.columns === undefined ? workedOut(meta, other).at(-1) : undefined;
  return amount === undefined || shown.some((f) => f.id === amount.id) ? shown : [...columns.slice(0, SHOWN - 1), amount];
}

/** The columns of a record's lines: the chosen ones, else every field but the link to the record. */
export function lineColumns(meta: WorkspaceMeta, object: string, via: string, chosen?: readonly string[]): FieldInfo[] {
  return (chosen ?? meta.fields(object).map((f) => f.props.key))
    .map((k) => meta.field(object, k))
    .filter((f): f is FieldInfo => f !== undefined && f.props.key !== via && f.props.type !== 'json');
}

/** The columns a document prints of the record's lines: its own (what the other side reads), else all that show. */
export function documentColumns(meta: WorkspaceMeta, element: LayoutElement, object: string, via: string): string[] {
  return element.columns !== undefined
    ? element.columns.filter((k) => meta.field(object, k) !== undefined)
    : meta
        .fields(object)
        .filter((f) => f.props.key !== via && f.props.type !== 'json' && f.props.hidden !== true)
        .map((f) => f.props.key);
}

/** The tables of a document, in their order: which lines, how they link here, and the columns printed of them. */
export function documentTables(
  meta: WorkspaceMeta,
  objectKey: string,
  element: LayoutElement,
): { readonly object: string; readonly title: string; readonly via: string; readonly columns: string[] }[] {
  const kids = meta.children(objectKey);
  const first = linesObject(meta, objectKey, element);
  if (!first) return [];
  const table = (kid: typeof first, columns: readonly string[] | undefined) => {
    const key = kid.object.props.key;
    const via = kid.via.props.key;
    const chosen: LayoutElement = { id: element.id, kind: 'block', ...(columns !== undefined ? { columns: [...columns] } : {}) };
    return { object: key, title: kid.object.props.labelPlural, via, columns: documentColumns(meta, chosen, key, via) };
  };
  return [
    table(first, element.columns),
    ...(element.tables ?? []).flatMap((t) => {
      const kid = kids.find((k) => k.object.props.key === t.object);
      return kid && kid !== first ? [table(kid, t.columns)] : [];
    }),
  ];
}

/** What a table block of this object is called and which columns it has, before any record is known. */
export function blockColumns(
  meta: WorkspaceMeta,
  object: string,
  element: LayoutElement,
): { readonly title: string; readonly columns: readonly FieldInfo[] } | undefined {
  if (element.block === 'related') {
    const o = meta.object(element.object ?? '');
    const via = linkOf(meta, element.object ?? '', object, element.via);
    return o && via ? { title: o.props.labelPlural, columns: relatedColumns(meta, element, via) } : undefined;
  }
  if (element.block !== 'lines' && element.block !== 'document') return undefined;
  const kid = linesObject(meta, object, element);
  if (!kid) return undefined;
  const key = kid.object.props.key;
  const via = kid.via.props.key;
  const chosen = element.block === 'document' ? documentColumns(meta, element, key, via) : element.columns;
  return { title: kid.object.props.labelPlural, columns: lineColumns(meta, key, via, chosen) };
}
