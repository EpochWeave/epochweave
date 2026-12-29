import type { PublicPageStore, PublishedPage } from '@ew/platform/commands';
import { jsonb, type Migration, type TableRow, type TenantDatabase } from '@ew/platform/tenancy';
import { screenPropsSchema } from '@ew/shared/contracts';

export const PUBLIC_PAGE_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_public_pages',
    sql: `
-- Screens anybody may open (ADR 0056), as they were when they were published.
CREATE TABLE ew.public_pages (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  id uuid NOT NULL,
  screen text NOT NULL,
  address text NOT NULL UNIQUE,
  props jsonb NOT NULL,
  published_by uuid NOT NULL REFERENCES ew.users(id),
  published_at timestamptz NOT NULL,
  received integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, screen)
);
ALTER TABLE ew.public_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.public_pages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.public_pages
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.public_pages TO ew_app;
-- An address says which workspace it is of, so it is looked up before one is known.
GRANT SELECT ON ew.public_pages TO ew_system;
`,
  },
];

const toPage = (r: TableRow<'ew.public_pages'>): PublishedPage => ({
  tenantId: r.tenant_id,
  id: r.id,
  screen: r.screen,
  address: r.address,
  props: screenPropsSchema.parse(r.props),
  publishedBy: r.published_by,
  publishedAt: new Date(r.published_at).toISOString(),
  received: r.received,
});

export class PgPublicPages implements PublicPageStore {
  constructor(private readonly db: TenantDatabase) {}

  async at(address: string): Promise<PublishedPage | undefined> {
    const r = await this.db.systemDb.selectFrom('ew.public_pages').selectAll().where('address', '=', address).executeTakeFirst();
    return r && toPage(r);
  }

  async list(tenantId: string): Promise<PublishedPage[]> {
    const rows = await this.db.tx(tenantId, (q) => q.selectFrom('ew.public_pages').selectAll().orderBy('published_at', 'desc').execute());
    return rows.map(toPage);
  }

  async save(p: PublishedPage): Promise<void> {
    const now = { props: jsonb(p.props), published_by: p.publishedBy, published_at: p.publishedAt };
    await this.db.tx(p.tenantId, (q) =>
      q
        .insertInto('ew.public_pages')
        .values({ tenant_id: p.tenantId, id: p.id, screen: p.screen, address: p.address, ...now })
        .onConflict((c) => c.columns(['tenant_id', 'screen']).doUpdateSet(now))
        .execute(),
    );
  }

  async remove(tenantId: string, screen: string): Promise<boolean> {
    const r = await this.db.tx(tenantId, (q) => q.deleteFrom('ew.public_pages').where('screen', '=', screen).executeTakeFirst());
    return r.numDeletedRows > 0n;
  }

  async count(tenantId: string, id: string): Promise<void> {
    await this.db.tx(tenantId, (q) =>
      q
        .updateTable('ew.public_pages')
        .set((eb) => ({ received: eb('received', '+', 1) }))
        .where('id', '=', id)
        .execute(),
    );
  }
}
