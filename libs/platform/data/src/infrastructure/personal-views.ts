import { viewPropsSchema, type ViewProps } from '@ew/shared/contracts';
import { jsonb, type Migration, type TableRow, type TenantDatabase } from '@ew/platform/tenancy';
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

const VIEW_COLUMNS = ['id', 'object', 'props', 'version', 'updated_at'] as const;

const toView = (r: Pick<TableRow<'ew.personal_views'>, (typeof VIEW_COLUMNS)[number]>): PersonalView => ({
  id: r.id,
  object: r.object,
  props: viewPropsSchema.parse(r.props),
  version: r.version,
  updatedAt: new Date(r.updated_at).toISOString(),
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
    const rows = await this.db.tx(tenantId, (q) =>
      q
        .selectFrom('ew.personal_views')
        .select(VIEW_COLUMNS)
        .where('user_id', '=', userId)
        .where('object', '=', object)
        .orderBy('updated_at')
        .orderBy('id')
        .execute(),
    );
    return rows.map(toView);
  }

  /** Create (no id) or replace (id and the version you read) one of your views. */
  async save(tenantId: string, userId: string, input: { id?: string; version?: number; props: unknown }): Promise<PersonalView> {
    const parsed = viewPropsSchema.safeParse(input.props);
    if (!parsed.success)
      throw new DomainError('VALIDATION_FAILED', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const props = parsed.data;
    const now = this.clock.now();
    return this.db.tx(tenantId, async (q) => {
      const mine = q.selectFrom('ew.personal_views').where('user_id', '=', userId);
      if (input.id === undefined) {
        const n = await mine
          .where('object', '=', props.object)
          .select((eb) => eb.fn.countAll<string>().as('n'))
          .executeTakeFirst();
        if (Number(n?.n ?? 0) >= LIMIT)
          throw new DomainError('VALIDATION_FAILED', `You can keep at most ${String(LIMIT)} views of one object`);
        const created = await q
          .insertInto('ew.personal_views')
          .values({ tenant_id: tenantId, id: uuidv7(), user_id: userId, object: props.object, props: jsonb(props), updated_at: now })
          .returning(VIEW_COLUMNS)
          .executeTakeFirstOrThrow();
        return toView(created);
      }
      let change = q
        .updateTable('ew.personal_views')
        .set((eb) => ({ props: jsonb(props), version: eb('version', '+', 1), updated_at: now }))
        .where('id', '=', input.id)
        .where('user_id', '=', userId)
        .where('object', '=', props.object);
      if (input.version !== undefined) change = change.where('version', '=', input.version);
      const row = await change.returning(VIEW_COLUMNS).executeTakeFirst();
      if (row) return toView(row);
      const exists = await mine.where('id', '=', input.id).select('id').executeTakeFirst();
      if (!exists) throw new DomainError('NOT_FOUND', 'No such view');
      throw new DomainError('VERSION_CONFLICT', 'The view changed since you opened it; reload and try again');
    });
  }

  async remove(tenantId: string, userId: string, id: string): Promise<void> {
    const r = await this.db.tx(tenantId, (q) =>
      q.deleteFrom('ew.personal_views').where('id', '=', id).where('user_id', '=', userId).executeTakeFirst(),
    );
    if (r.numDeletedRows === 0n) throw new DomainError('NOT_FOUND', 'No such view');
  }
}
