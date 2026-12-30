import { tablesOf, type DocumentProps, type FieldProps } from './metadata';

/** A field reached from a record through links: the links to follow, then the field. */
export interface FollowedPath {
  readonly links: readonly FieldProps[];
  readonly field: FieldProps;
}

/** What a path such as "booking.customer.phone" leads to, or undefined when a part of it does not exist. */
export function followPath(path: string, object: string, fieldsOf: (object: string) => readonly FieldProps[]): FollowedPath | undefined {
  const parts = path.split('.');
  const links: FieldProps[] = [];
  let at = object;
  for (const [i, part] of parts.entries()) {
    const field = fieldsOf(at).find((f) => f.key === part);
    if (!field) return undefined;
    if (i === parts.length - 1) return { links, field };
    if (field.type !== 'relation' || field.target === undefined) return undefined;
    links.push(field);
    at = field.target;
  }
  return undefined;
}

/** What the workspace has, as far as a document needs to know. */
export interface DocumentSetup {
  /** The fields of an object; undefined when there is no such object. */
  readonly fieldsOf: (object: string) => readonly FieldProps[] | undefined;
  /** The keys of the stages an object's records go through. */
  readonly stagesOf: (object: string) => ReadonlySet<string>;
}

const AMOUNTS: ReadonlySet<string> = new Set(['money', 'decimal', 'integer']);

/** Everything a document names that is not there, in words for the person who wrote it. */
export function documentProblems(d: DocumentProps, setup: DocumentSetup): string[] {
  if (setup.fieldsOf(d.object) === undefined) return [`is for "${d.object}", which does not exist`];
  const out: string[] = [];
  const field = (path: string, object: string, what: string): FieldProps | undefined => {
    const found = followPath(path, object, (o) => setup.fieldsOf(o) ?? [])?.field;
    if (!found) out.push(`${what} "${path}", which ${object} does not have`);
    else if (found.type === 'json') out.push(`${what} "${path}", which is structured data and cannot be printed`);
    return found;
  };
  const stages = setup.stagesOf(d.object);
  for (const s of d.stages ?? []) if (!stages.has(s)) out.push(`is offered in the stage "${s}", which ${d.object} does not have`);
  for (const f of d.fields ?? []) field(f.field, d.object, 'prints');
  if (d.party) {
    const party = field(d.party.field, d.object, 'is addressed to');
    if (party && (party.type !== 'relation' || party.target === undefined))
      out.push(`is addressed to "${d.party.field}", which is not a link to a record`);
    else if (party?.target !== undefined) for (const f of d.party.fields ?? []) field(f, party.target, 'prints under the address');
  }
  for (const { object, via, columns } of tablesOf(d)) {
    const link = setup.fieldsOf(object)?.find((f) => f.key === via);
    if (link?.type !== 'relation' || link.target !== d.object)
      out.push(`lists "${object}" by "${via}", which does not link it to ${d.object}`);
    else for (const c of columns) field(c.field, object, 'has the column');
  }
  for (const t of d.totals ?? []) {
    const total = field(t.field, d.object, 'has the total');
    if (total && !AMOUNTS.has(total.type)) out.push(`has the total "${t.field}", which is not an amount or a number`);
  }
  for (const n of d.notes ?? []) if (n.field !== undefined) field(n.field, d.object, 'has the note');
  return out;
}
