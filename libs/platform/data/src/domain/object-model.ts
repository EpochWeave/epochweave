import { fieldPropsSchema, objectPropsSchema, type FieldProps, type ObjectProps } from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
import { DomainError } from '@ew/shared/utils';
import { desiredTables, type TableSpec } from './storage';

/** One object's effective metadata and storage, as the record repository needs it. */
export interface ObjectModel {
  readonly object: ObjectProps;
  readonly fields: readonly FieldProps[];
  readonly table: TableSpec;
  /** Set when some fields are kept back from the reader: `fields` is then without them. */
  readonly withheld?: { readonly keys: ReadonlySet<string>; readonly all: readonly FieldProps[] };
}

/** The object as someone sees it who may not see these fields. Whatever is read or asked with it leaves them out. */
export function withoutFields(m: ObjectModel, hidden: ReadonlySet<string>): ObjectModel {
  const all = m.withheld?.all ?? m.fields;
  // The amount in the workspace's currency tells as much as the amount itself.
  const inBase = new Set(all.filter((f) => hidden.has(f.key) && f.convert !== undefined).map((f) => `${f.key}Base`));
  const keys = new Set(all.map((f) => f.key).filter((k) => hidden.has(k) || inBase.has(k)));
  if (keys.size === 0) return m;
  const { titleField, ...object } = m.object;
  return {
    ...m,
    object: titleField === undefined || keys.has(titleField) ? object : m.object,
    fields: m.fields.filter((f) => !keys.has(f.key)),
    withheld: { keys, all },
  };
}

/** Why a field cannot be used: it is not there, or this reader may not see it. */
export function noSuchField(m: ObjectModel, field: string): DomainError {
  return m.withheld?.keys.has(field) === true
    ? new DomainError('FORBIDDEN', `This uses a field of ${m.object.labelPlural} that your role does not see`, { hidden: true })
    : new DomainError('VALIDATION_FAILED', `${m.object.key} has no field "${field}"`);
}

/** Objects and fields of a resolved workspace, with their storage. */
export function objectModels(components: ReadonlyMap<string, ResolvedComponent>): Map<string, ObjectModel> {
  const objects: ObjectProps[] = [];
  const fields: FieldProps[] = [];
  for (const c of components.values()) {
    if (c.type === 'object') {
      const p = objectPropsSchema.safeParse(c.props);
      if (p.success) objects.push(p.data);
    } else if (c.type === 'field') {
      const p = fieldPropsSchema.safeParse(c.props);
      if (p.success) fields.push(p.data);
    }
  }
  const tables = desiredTables(objects, fields);
  const out = new Map<string, ObjectModel>();
  for (const t of tables) {
    const object = objects.find((o) => o.key === t.object);
    if (object) out.set(t.object, { object, fields: fields.filter((f) => f.object === t.object), table: t });
  }
  return out;
}
