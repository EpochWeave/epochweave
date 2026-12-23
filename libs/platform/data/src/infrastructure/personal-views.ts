import { viewPropsSchema, type ViewProps } from '@ew/shared/contracts';
import type { Migration, TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, systemClock, uuidv7, type Clock } from '@ew/shared/utils';

/** A view one person saved for themselves. Workspace views are metadata components instead. */
export interface PersonalView {
  readonly id: string;
  readonly object: string;
  readonly props: ViewProps;
  readonly version: number;
  readonly updatedAt: string;
}

export const PERSONAL_VIEWS_MIGRATIONS: readonly Migration[] = [
  {
    id: '0008_personal_views',
    sql: `
CREATE TABLE ew.personal_views (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  object text NOT NULL,
  props jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX personal_views_owner ON ew.personal_views (tenant_id, user_id, object);
ALTER TABLE ew.personal_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.personal_views FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.personal_views
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.personal_views TO ew_app;
`,
  },
];

/** At most this many personal views per person and object. */
const LIMIT = 100;

interface Row {
  id: string;
  object: string;
  props: unknown;
  version: number;
  updated_at: Date;
}

const toView = (r: Row): PersonalView => ({
  id: r.id,
  object: r.object,
  props: viewPropsSchema.parse(r.props),
  version: r.version,
  updatedAt: r.updated_at.toISOString(),
});

/**
 * Personal views, stored per person. Every method takes the person explicitly: nobody reads or
 * changes another person's views, and row-level security keeps workspaces apart.
 */
export class PersonalViews {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock = systemClock,
  ) {}

  async list(tenantId: string, userId: string, object: string): Promise<PersonalView[]> {
    return this.db.withTenant(tenantId, async (c) =>
      (
        await c.query<Row>(
          'SELECT id, object, props, version, updated_at FROM ew.personal_views WHERE user_id = $1 AND object = $2 ORDER BY updated_at, id',
          [userId, object],
        )
      ).rows.map(toView),
    );
  }

  /** Create (no id) or replace (id and the version you read) one of your views. */
  async save(tenantId: string, userId: string, input: { id?: string; version?: number; props: unknown }): Promise<PersonalView> {
    const parsed = viewPropsSchema.safeParse(input.props);
    if (!parsed.success)
      throw new DomainError('VALIDATION_FAILED', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const props = parsed.data;
    const now = this.clock.now();
    return this.db.withTenant(tenantId, async (c) => {
      if (input.id === undefined) {
        const n = await c.query<{ n: string }>('SELECT count(*) AS n FROM ew.personal_views WHERE user_id = $1 AND object = $2', [
          userId,
          props.object,
        ]);
        if (Number(n.rows[0]?.n ?? 0) >= LIMIT)
          throw new DomainError('VALIDATION_FAILED', `You can keep at most ${String(LIMIT)} views of one object`);
        const r = await c.query<Row>(
          `INSERT INTO ew.personal_views (tenant_id, id, user_id, object, props, updated_at)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5) RETURNING id, object, props, version, updated_at`,
          [uuidv7(), userId, props.object, JSON.stringify(props), now],
        );
        return toView(r.rows[0] as Row);
      }
      const r = await c.query<Row>(
        `UPDATE ew.personal_views SET props = $1, version = version + 1, updated_at = $2
         WHERE id = $3 AND user_id = $4 AND object = $5 AND ($6::int IS NULL OR version = $6)
         RETURNING id, object, props, version, updated_at`,
        [JSON.stringify(props), now, input.id, userId, props.object, input.version ?? null],
      );
      const row = r.rows[0];
      if (row) return toView(row);
      const exists = await c.query('SELECT 1 FROM ew.personal_views WHERE id = $1 AND user_id = $2', [input.id, userId]);
      if (exists.rowCount === 0) throw new DomainError('NOT_FOUND', 'No such view');
      throw new DomainError('VERSION_CONFLICT', 'The view changed since you opened it; reload and try again');
    });
  }

  async remove(tenantId: string, userId: string, id: string): Promise<void> {
    await this.db.withTenant(tenantId, async (c) => {
      const r = await c.query('DELETE FROM ew.personal_views WHERE id = $1 AND user_id = $2', [id, userId]);
      if (r.rowCount === 0) throw new DomainError('NOT_FOUND', 'No such view');
    });
  }
}
