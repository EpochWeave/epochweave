import { fieldPropsSchema, objectPropsSchema, type FieldProps, type ObjectProps } from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
import { desiredTables, type TableSpec } from './storage';

/** One object's effective metadata and storage, as the record repository needs it. */
export interface ObjectModel {
  readonly object: ObjectProps;
  readonly fields: readonly FieldProps[];
  readonly table: TableSpec;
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
