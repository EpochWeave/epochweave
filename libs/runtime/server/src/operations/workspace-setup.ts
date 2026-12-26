import { sql } from 'kysely';
import type { Migration, TenantDatabase } from '@ew/platform/tenancy';
import type { SetupStep } from '@ew/platform/commands';

/** Onboarding state of each workspace (ADR 0036): steps an owner confirmed, and whether the checklist is hidden. */
export const SETUP_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_workspace_setup',
    sql: `
CREATE TABLE ew.workspace_setup (
  tenant_id uuid PRIMARY KEY REFERENCES ew.tenants(id),
  confirmed text[] NOT NULL DEFAULT '{}',
  dismissed_at timestamptz,
  updated_at timestamptz NOT NULL
);
ALTER TABLE ew.workspace_setup ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.workspace_setup FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.workspace_setup
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.workspace_setup TO ew_app;
`,
  },
];

export class WorkspaceSetupStore {
  constructor(private readonly db: TenantDatabase) {}

  async state(tenantId: string): Promise<{ confirmed: SetupStep[]; dismissedAt: string | null }> {
    const r = await this.db.tx(tenantId, (q) =>
      q.selectFrom('ew.workspace_setup').select(['confirmed', 'dismissed_at']).where('tenant_id', '=', tenantId).executeTakeFirst(),
    );
    return {
      confirmed: (r?.confirmed ?? []) as SetupStep[],
      dismissedAt: r?.dismissed_at ? new Date(r.dismissed_at).toISOString() : null,
    };
  }

  async confirm(tenantId: string, step: SetupStep, at: Date): Promise<void> {
    await this.db.tx(tenantId, (q) =>
      q
        .insertInto('ew.workspace_setup')
        .values({ tenant_id: tenantId, confirmed: [step], updated_at: at })
        .onConflict((oc) =>
          oc.column('tenant_id').doUpdateSet({
            // Each step once, in the order confirmed.
            confirmed: sql<string[]>`CASE WHEN ${step} = ANY(ew.workspace_setup.confirmed) THEN ew.workspace_setup.confirmed
              ELSE array_append(ew.workspace_setup.confirmed, ${step}) END`,
            updated_at: at,
          }),
        )
        .execute(),
    );
  }

  /** Hide (or show again) the setup checklist for everyone in the workspace. */
  async dismiss(tenantId: string, hidden: boolean, at: Date): Promise<void> {
    const dismissed = hidden ? at : null;
    await this.db.tx(tenantId, (q) =>
      q
        .insertInto('ew.workspace_setup')
        .values({ tenant_id: tenantId, dismissed_at: dismissed, updated_at: at })
        .onConflict((oc) => oc.column('tenant_id').doUpdateSet({ dismissed_at: dismissed, updated_at: at }))
        .execute(),
    );
  }

  /** Other members, or invitations not accepted and not expired. */
  async hasTeam(tenantId: string, now: Date): Promise<boolean> {
    return this.db.tx(tenantId, async (q) => {
      const members = await q
        .selectFrom('ew.memberships')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('tenant_id', '=', tenantId)
        .executeTakeFirst();
      if (Number(members?.n ?? 0) > 1) return true;
      const invited = await q
        .selectFrom('ew.invitations')
        .select('id')
        .where('tenant_id', '=', tenantId)
        .where('accepted_at', 'is', null)
        .where('expires_at', '>', now)
        .limit(1)
        .executeTakeFirst();
      return invited !== undefined;
    });
  }
}
