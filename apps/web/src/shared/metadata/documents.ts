import type { DocumentProps, FieldProps } from '@ew/shared/contracts';
import type { DocumentInfo, FieldInfo, WorkspaceMeta } from './metadata';
import type { RecordJson } from '../format/values';

const AMOUNTS: ReadonlySet<FieldProps['type']> = new Set(['money', 'decimal', 'integer']);
/** Columns a table starts with. */
export const MAX_COLUMNS = 5;

export interface Choice {
  readonly value: string;
  readonly label: string;
}

/** The documents a record can be made into now: those of its object, in its stage. */
export function documentsFor(meta: WorkspaceMeta, record: RecordJson): DocumentInfo[] {
  const stages = meta.flows(record.object).map((f) => record.values[f.props.field]);
  return meta.documents(record.object).filter((d) => d.props.stages === undefined || d.props.stages.some((s) => stages.includes(s)));
}

const printable = (f: FieldInfo): boolean => f.props.type !== 'json' && f.props.hidden !== true;
const isLink = (f: FieldInfo): boolean => f.props.type === 'relation' && f.props.target !== undefined;

/** Fields a document can print as details: the record's own, and those of the records it links to. */
export function detailChoices(meta: WorkspaceMeta, object: string): Choice[] {
  const own = meta.fields(object).filter(printable);
  return [
    ...own.map((f) => ({ value: f.props.key, label: f.props.label })),
    ...own.filter(isLink).flatMap((link) =>
      meta
        .fields(link.props.target ?? '')
        .filter(printable)
        .map((f) => ({ value: `${link.props.key}.${f.props.key}`, label: `${link.props.label}: ${f.props.label}` })),
    ),
  ];
}

/** Records a document can be addressed to: linked ones, and those they link to. */
export function partyChoices(meta: WorkspaceMeta, object: string): (Choice & { readonly target: string })[] {
  const links = (of: string): FieldInfo[] => meta.fields(of).filter((f) => printable(f) && isLink(f));
  return links(object).flatMap((l) => [
    { value: l.props.key, label: l.props.label, target: l.props.target ?? '' },
    ...links(l.props.target ?? '')
      .filter((next) => next.props.target !== object)
      .map((next) => ({
        value: `${l.props.key}.${next.props.key}`,
        label: `${l.props.label}: ${next.props.label}`,
        target: next.props.target ?? '',
      })),
  ]);
}

/** Records a document can list: the parts of the record, then others that link to it. */
export const tableChoices = (meta: WorkspaceMeta, object: string): Choice[] => {
  const kinds = [...meta.children(object), ...meta.linking(object)].filter((k) => k.object.props.hidden !== true);
  return kinds.map((k) => ({
    value: `${k.object.props.key}|${k.via.props.key}`,
    label:
      kinds.filter((x) => x.object.id === k.object.id).length > 1
        ? `${k.object.props.labelPlural} by ${k.via.props.label}`
        : k.object.props.labelPlural,
  }));
};

/** The columns a table of an object's lines can have. */
export const columnChoices = (meta: WorkspaceMeta, lines: { readonly object: string; readonly via: string }): Choice[] =>
  meta
    .fields(lines.object)
    .filter((f) => printable(f) && f.props.key !== lines.via)
    .map((f) => ({ value: f.props.key, label: f.props.label }));

/** Fields that can stand under the table as totals. */
export const totalChoices = (meta: WorkspaceMeta, object: string): Choice[] =>
  meta
    .fields(object)
    .filter((f) => printable(f) && AMOUNTS.has(f.props.type))
    .map((f) => ({ value: f.props.key, label: f.props.label }));

/**
 * A first layout made from an object's fields, so there is something good to change. It is for people outside,
 * so a field that is hidden from any role is left out until someone adds it.
 */
export function suggestDocument(meta: WorkspaceMeta, object: string, hidden: ReadonlySet<string> = new Set()): DocumentProps {
  const open = (of: string) => (f: FieldInfo) => !hidden.has(`${of}.${f.props.key}`);
  const fields = meta.fields(object).filter((f) => printable(f) && open(object)(f));
  const calculated = meta.calculatedFields(object);
  const party = fields.find((f) => isLink(f) && f.props.parent !== true);
  const contacts = meta
    .fields(party?.props.target ?? '')
    .filter((f) => (f.props.type === 'phone' || f.props.type === 'email') && open(f.props.object)(f));
  const kids = meta.children(object);
  const kid = kids.find((k) => meta.fields(k.object.props.key).some((f) => f.props.type === 'money')) ?? kids[0];
  const starting = (k: (typeof kids)[number]) => {
    const lines = { object: k.object.props.key, via: k.via.props.key };
    return {
      ...lines,
      columns: columnChoices(meta, lines)
        .filter((c) => !hidden.has(`${lines.object}.${c.value}`))
        .slice(0, MAX_COLUMNS)
        .map((c) => ({ field: c.value })),
    };
  };
  const priced = kids.filter((k) => k !== kid && meta.fields(k.object.props.key).some((f) => f.props.type === 'money'));
  const money = fields.filter((f) => f.props.type === 'money');
  const totals = money.some((f) => calculated.has(f.props.key)) ? money.filter((f) => calculated.has(f.props.key)) : money;
  const named = (list: readonly { props: { key: string } }[]): { field: string }[] => list.map((f) => ({ field: f.props.key }));
  return {
    name: meta.object(object)?.props.labelSingular ?? 'Document',
    object,
    ...(party ? { party: { field: party.props.key, fields: contacts.map((f) => f.props.key) } } : {}),
    fields: named(fields.filter((f) => f.props.type === 'date')),
    ...(kid ? { lines: starting(kid) } : {}),
    ...(priced.length > 0 ? { moreLines: priced.slice(0, 4).map(starting) } : {}),
    totals: named(totals),
  };
}
