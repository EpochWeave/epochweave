import type { TableSpec } from './storage';

export interface ActualColumn {
  readonly column: string;
  readonly sqlType: string;
}

export interface ActualTable {
  readonly table: string;
  readonly columns: readonly ActualColumn[];
  readonly uniqueColumns: readonly string[];
  /** Relation and lookup columns that already have their index. */
  readonly indexedColumns: readonly string[];
  /** The orders that already have their index, as `orderOf` writes them. */
  readonly orders: readonly string[];
}

export interface DdlStep {
  readonly sql: string;
  readonly description: string;
  /** Loses stored data. */
  readonly destructive: boolean;
}

export interface DdlPlan {
  readonly steps: readonly DdlStep[];
  /** Changes that cannot be made automatically (e.g. a column type change). */
  readonly blocked: readonly string[];
}

const q = (s: string): string => {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(s)) throw new Error(`Refusing unsafe SQL identifier "${s}"`);
  return `"${s}"`;
};

function normalize(t: string): string {
  return t
    .replace(/^character varying$/, 'text')
    .replace(/^timestamp with time zone$/, 'timestamptz')
    .replace(/^ARRAY$/, 'text[]');
}

/** Every list ends in this order, so that each record has one place in it (RecordRepository.list). */
const LAST = ['created_at', 'id'];
/** An index's order: its columns, one that runs backwards marked. */
export const orderOf = (column?: string, desc = false): string =>
  [...(column !== undefined ? [desc ? `${column} desc` : column] : []), ...LAST].join(',');
/** Fields that lists and calendars are commonly put in order of, either way; empty values come last in both. */
const ORDERED: ReadonlySet<string> = new Set(['date', 'timestamptz']);

const ARCHIVED = /__arch(\d+)$/;

/** The archived copies of a table, newest first: "<table>__arch<n>". */
function archivesOf(table: string, actual: readonly ActualTable[]): ActualTable[] {
  const base = archiveBase(table);
  return actual
    .filter((a) => a.table.startsWith(`${base}__arch`) && ARCHIVED.test(a.table))
    .sort((a, b) => Number(ARCHIVED.exec(b.table)?.[1]) - Number(ARCHIVED.exec(a.table)?.[1]));
}
const archiveBase = (table: string): string => table.slice(0, 52);

/**
 * Plan the DDL that brings a tenant schema from what exists to what the metadata needs. Additive
 * steps run automatically; drops are marked destructive; type changes are blocked (they need a
 * data migration). A module's tables that are no longer wanted (the module was uninstalled) are
 * archived, not dropped: renamed "<table>__arch<n>", kept with their data, and restored when the
 * module comes back. The workspace's own objects are dropped, which loses data and needs approval.
 * Pure: reads nothing, runs nothing.
 */
export function planDdl(schema: string, desired: readonly TableSpec[], actual: readonly ActualTable[]): DdlPlan {
  const steps: DdlStep[] = [];
  const blocked: string[] = [];
  const s = q(schema);
  const wanted = new Set(desired.map((t) => t.table));
  const ordered = [...desired].sort((a, b) => a.table.localeCompare(b.table));

  for (const t of ordered) {
    let existing = actual.find((a) => a.table === t.table);
    const T = `${s}.${q(t.table)}`;
    const archive = existing ? undefined : archivesOf(t.table, actual)[0];
    if (archive) {
      // The module is back: its archived table, with its data, becomes the table again.
      steps.push({
        sql: `ALTER TABLE ${s}.${q(archive.table)} RENAME TO ${q(t.table)}`,
        description: `restore archived ${t.object}`,
        destructive: false,
      });
      existing = { ...archive, table: t.table };
    }
    if (!existing) {
      steps.push({
        sql: `CREATE TABLE ${T} (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by jsonb NOT NULL,
  updated_by jsonb NOT NULL,
  deleted_at timestamptz
)`,
        description: `create table for ${t.object}`,
        destructive: false,
      });
      steps.push({
        sql: `ALTER TABLE ${T} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${T} FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON ${T} USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid); GRANT SELECT, INSERT, UPDATE ON ${T} TO ew_app`,
        description: `protect ${t.object} with row-level security`,
        destructive: false,
      });
    }
    const order = (name: string, column?: string, desc = false): void => {
      if (existing?.orders.includes(orderOf(column, desc)) === true) return;
      const first = column === undefined ? '' : `${q(column)}${desc ? ' DESC NULLS LAST' : ''}, `;
      steps.push({
        sql: `CREATE INDEX ON ${T} (${first}${LAST.map(q).join(', ')}) WHERE deleted_at IS NULL`,
        description: `order ${name}${desc ? ', last first' : ''}`,
        destructive: false,
      });
    };
    order(t.object);
    const have = new Map((existing?.columns ?? []).map((c) => [c.column, normalize(c.sqlType)]));
    for (const c of t.columns) {
      for (const col of [{ column: c.column, sqlType: c.sqlType }, ...(c.companion ? [c.companion] : [])]) {
        const current = have.get(col.column);
        if (current === undefined) {
          steps.push({
            sql: `ALTER TABLE ${T} ADD COLUMN ${q(col.column)} ${col.sqlType}`,
            description: `add ${t.object}.${c.field}`,
            destructive: false,
          });
        } else if (current !== col.sqlType) {
          blocked.push(`${t.object}.${c.field}: stored as ${current}, metadata asks for ${col.sqlType}; this needs a data migration`);
        }
      }
      if (c.references !== undefined && !have.has(c.column)) {
        steps.push({
          sql: `ALTER TABLE ${T} ADD CONSTRAINT ${q(`fk_${t.table}_${c.column}`.slice(0, 63))} FOREIGN KEY (${q(c.column)}) REFERENCES ${s}.${q(c.references)} (id)`,
          description: `link ${t.object}.${c.field} to its target`,
          destructive: false,
        });
      }
      if (ORDERED.has(c.sqlType)) {
        order(`${t.object}.${c.field}`, c.column);
        order(`${t.object}.${c.field}`, c.column, true);
      }
      if ((c.references !== undefined || c.lookup === true) && !(existing?.indexedColumns.includes(c.column) ?? false)) {
        steps.push({
          sql: `CREATE INDEX ON ${T} (${q(c.column)}) WHERE ${q(c.column)} IS NOT NULL`,
          description: `index ${t.object}.${c.field}`,
          destructive: false,
        });
      }
      const isUnique = existing?.uniqueColumns.includes(c.column) ?? false;
      if (c.unique && !isUnique) {
        steps.push({
          sql: `CREATE UNIQUE INDEX ${q(`uq_${t.table}_${c.column}`.slice(0, 63))} ON ${T} (${q(c.column)}) WHERE deleted_at IS NULL`,
          description: `make ${t.object}.${c.field} unique`,
          destructive: false,
        });
      } else if (!c.unique && isUnique) {
        steps.push({
          sql: `DROP INDEX ${s}.${q(`uq_${t.table}_${c.column}`.slice(0, 63))}`,
          description: `${t.object}.${c.field} no longer unique`,
          destructive: false,
        });
      }
    }
    if (existing) {
      const keep = new Set([
        'id',
        'tenant_id',
        'version',
        'created_at',
        'updated_at',
        'created_by',
        'updated_by',
        'deleted_at',
        ...t.columns.flatMap((c) => [c.column, ...(c.companion ? [c.companion.column] : [])]),
      ]);
      for (const col of existing.columns) {
        if (!keep.has(col.column))
          steps.push({
            sql: `ALTER TABLE ${T} DROP COLUMN ${q(col.column)}`,
            description: `drop column ${t.table}.${col.column}`,
            destructive: true,
          });
      }
    }
  }
  const restored = new Set(
    ordered.flatMap((t) => (actual.some((a) => a.table === t.table) ? [] : (archivesOf(t.table, actual)[0]?.table ?? []))),
  );
  for (const a of actual) {
    if (wanted.has(a.table) || ARCHIVED.test(a.table) || restored.has(a.table)) continue;
    if (a.table.startsWith('custom__')) {
      steps.push({ sql: `DROP TABLE ${s}.${q(a.table)}`, description: `drop table ${a.table}`, destructive: true });
      continue;
    }
    const n = Math.max(0, ...archivesOf(a.table, actual).map((x) => Number(ARCHIVED.exec(x.table)?.[1]))) + 1;
    steps.push({
      sql: `ALTER TABLE ${s}.${q(a.table)} RENAME TO ${q(`${archiveBase(a.table)}__arch${String(n)}`)}`,
      description: `archive table ${a.table} with its data`,
      destructive: false,
    });
  }
  // Foreign keys need their targets: create tables first, then columns and constraints.
  const rank = (st: DdlStep): number =>
    st.sql.startsWith('CREATE TABLE')
      ? 0
      : st.sql.includes('ROW LEVEL SECURITY')
        ? 1
        : st.sql.includes('FOREIGN KEY')
          ? 3
          : st.destructive
            ? 4
            : 2;
  return {
    steps: steps
      .map((st, i) => ({ st, i }))
      .sort((a, b) => rank(a.st) - rank(b.st) || a.i - b.i)
      .map((x) => x.st),
    blocked,
  };
}
