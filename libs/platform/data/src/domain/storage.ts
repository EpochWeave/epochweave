import { z } from 'zod';
import type { FieldProps, ObjectProps } from '@ew/shared/contracts';
import { snakeCase } from '@ew/shared/utils';

/** System columns every record table has. Field keys may not map onto them. */
export const SYSTEM_COLUMNS = ['id', 'tenant_id', 'version', 'created_at', 'updated_at', 'created_by', 'updated_by', 'deleted_at'] as const;

export interface ColumnSpec {
  readonly field: string;
  readonly column: string;
  readonly sqlType: string;
  /** Relations: the target table. */
  readonly references?: string;
  readonly unique: boolean;
  /** Records are looked up by it (whose, in which stage), so it has an index like a relation's. */
  readonly lookup?: boolean;
  /** Money stores its currency in a companion column. */
  readonly companion?: { readonly column: string; readonly sqlType: string };
}

export interface TableSpec {
  readonly object: string;
  readonly table: string;
  readonly columns: readonly ColumnSpec[];
}

export function tableName(objectKey: string): string {
  const [ns = '', name = ''] = objectKey.split('.');
  return `${ns}__${snakeCase(name)}`.slice(0, 63);
}

export function columnName(fieldKey: string): string {
  return snakeCase(fieldKey).slice(0, 55);
}

const SQL_TYPE: Readonly<Record<FieldProps['type'], string>> = {
  text: 'text',
  longText: 'text',
  integer: 'bigint',
  decimal: 'numeric',
  money: 'numeric',
  boolean: 'boolean',
  date: 'date',
  datetime: 'timestamptz',
  select: 'text',
  multiSelect: 'text[]',
  email: 'text',
  phone: 'text',
  url: 'text',
  relation: 'uuid',
  person: 'uuid',
  status: 'text',
  json: 'jsonb',
  file: 'jsonb',
  image: 'jsonb',
};

const sqlName = z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/);
const sqlType = z.enum([...new Set(Object.values(SQL_TYPE))]);
/** A table as another process asks for it: only names and types that metadata can lead to. */
export const tableSpecSchema = z
  .object({
    object: z.string().min(1).max(130),
    table: sqlName,
    columns: z
      .array(
        z
          .object({
            field: z.string().min(1).max(64),
            column: sqlName.refine((c) => !(SYSTEM_COLUMNS as readonly string[]).includes(c), 'A reserved column name'),
            sqlType,
            references: sqlName.optional(),
            unique: z.boolean(),
            lookup: z.boolean().optional(),
            companion: z.object({ column: sqlName, sqlType }).strict().optional(),
          })
          .strict(),
      )
      .max(1000),
  })
  .strict();

export class StorageError extends Error {
  override readonly name = 'StorageError';
}

/** The tables and columns a workspace's resolved objects and fields need. */
export function desiredTables(objects: readonly ObjectProps[], fields: readonly FieldProps[]): TableSpec[] {
  return objects
    .filter((o) => o.managedStorage !== true)
    .map((o) => {
      const columns: ColumnSpec[] = [];
      for (const f of fields.filter((x) => x.object === o.key)) {
        const column = columnName(f.key);
        if ((SYSTEM_COLUMNS as readonly string[]).includes(column))
          throw new StorageError(`Field ${o.key}.${f.key} uses the reserved column name "${column}"`);
        if (columns.some((c) => c.column === column || c.companion?.column === column))
          throw new StorageError(`Fields of ${o.key} map to the same column "${column}"`);
        columns.push({
          field: f.key,
          column,
          sqlType: SQL_TYPE[f.type],
          unique: f.unique === true,
          ...(f.type === 'person' || f.type === 'status' ? { lookup: true } : {}),
          ...(f.type === 'relation' && f.target !== undefined ? { references: tableName(f.target) } : {}),
          ...(f.type === 'money' ? { companion: { column: `${column}_currency`, sqlType: 'text' } } : {}),
        });
      }
      return { object: o.key, table: tableName(o.key), columns };
    });
}
