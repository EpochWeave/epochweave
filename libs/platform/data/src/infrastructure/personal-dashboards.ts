import { reportPropsSchema, type ReportProps } from '@ew/shared/contracts';
import { jsonb, type Migration, type TableRow, type TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, systemClock, uuidv7, type Clock } from '@ew/shared/utils';

/** A dashboard one person keeps for themselves (ADR 0036). Shared dashboards are workspace reports. */
export interface PersonalDashboard {
  readonly id: string;
  readonly props: ReportProps;
  readonly version: number;
  readonly updatedAt: string;
}

export const PERSONAL_DASHBOARDS_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_personal_dashboards',
    sql: `
CREATE TABLE ew.personal_dashboards (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  props jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX personal_dashboards_owner ON ew.personal_dashboards (tenant_id, user_id);
ALTER TABLE ew.personal_dashboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.personal_dashboards FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.personal_dashboards
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.personal_dashboards TO ew_app;
`,
  },
];

/** At most this many personal dashboards per person. */
const LIMIT = 30;

const COLUMNS = ['id', 'props', 'version', 'updated_at'] as const;
const toDashboard = (r: Pick<TableRow<'ew.personal_dashboards'>, (typeof COLUMNS)[number]>): PersonalDashboard => ({
  id: r.id,
  props: reportPropsSchema.parse(r.props),
  version: r.version,
  updatedAt: new Date(r.updated_at).toISOString(),
});

/**
 * Personal dashboards, stored per person. Every method takes the person explicitly: nobody reads or
 * changes another person's dashboards, and row-level security keeps workspaces apart.
 */
export class PersonalDashboards {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock = systemClock,
  ) {}

  async list(tenantId: string, userId: string): Promise<PersonalDashboard[]> {
    const rows = await this.db.tx(tenantId, (q) =>
      q.selectFrom('ew.personal_dashboards').select(COLUMNS).where('user_id', '=', userId).orderBy('updated_at').orderBy('id').execute(),
    );
    return rows.map(toDashboard);
  }

  async get(tenantId: string, userId: string, id: string): Promise<PersonalDashboard> {
    const r = await this.db.tx(tenantId, (q) =>
      q.selectFrom('ew.personal_dashboards').select(COLUMNS).where('id', '=', id).where('user_id', '=', userId).executeTakeFirst(),
    );
    if (!r) throw new DomainError('NOT_FOUND', 'No such dashboard of yours');
    return toDashboard(r);
  }

  /** Create (no id) or replace (id and the version you read) one of your dashboards. */
  async save(tenantId: string, userId: string, input: { id?: string; version?: number; props: ReportProps }): Promise<PersonalDashboard> {
    const props = reportPropsSchema.parse({ ...input.props, kind: 'dashboard' });
    const now = this.clock.now();
    return this.db.tx(tenantId, async (q) => {
      const mine = q.selectFrom('ew.personal_dashboards').where('user_id', '=', userId);
      if (input.id === undefined) {
        const n = await mine.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirst();
        if (Number(n?.n ?? 0) >= LIMIT) throw new DomainError('VALIDATION_FAILED', `You can keep at most ${String(LIMIT)} dashboards`);
        const created = await q
          .insertInto('ew.personal_dashboards')
          .values({ tenant_id: tenantId, id: uuidv7(), user_id: userId, props: jsonb(props), updated_at: now })
          .returning(COLUMNS)
          .executeTakeFirstOrThrow();
        return toDashboard(created);
      }
      let change = q
        .updateTable('ew.personal_dashboards')
        .set((eb) => ({ props: jsonb(props), version: eb('version', '+', 1), updated_at: now }))
        .where('id', '=', input.id)
        .where('user_id', '=', userId);
      if (input.version !== undefined) change = change.where('version', '=', input.version);
      const row = await change.returning(COLUMNS).executeTakeFirst();
      if (row) return toDashboard(row);
      const exists = await mine.where('id', '=', input.id).select('id').executeTakeFirst();
      if (!exists) throw new DomainError('NOT_FOUND', 'No such dashboard of yours');
      throw new DomainError('VERSION_CONFLICT', 'The dashboard changed since you opened it; reload and try again');
    });
  }

  async remove(tenantId: string, userId: string, id: string): Promise<void> {
    const r = await this.db.tx(tenantId, (q) =>
      q.deleteFrom('ew.personal_dashboards').where('id', '=', id).where('user_id', '=', userId).executeTakeFirst(),
    );
    if (r.numDeletedRows === 0n) throw new DomainError('NOT_FOUND', 'No such dashboard of yours');
  }
}
