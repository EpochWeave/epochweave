import { randomBytes } from 'node:crypto';
import { Client, type Pool } from 'pg';
import { TenantDatabase } from './database';
import { SchemaOwner } from './schema-owner';

export interface TestDatabase {
  /** Its system pool is the owner's, for tests of one library, whose tables have no system login's rights yet. */
  readonly db: TenantDatabase;
  /** The owner of the tables, to look at and set up what no process may. */
  readonly owner: Pool;
  readonly schemas: SchemaOwner;
  /** What a process gets in production: the narrow logins. `console` has the staff's tables too. */
  readonly urls: { readonly ownerUrl: string; readonly systemUrl: string; readonly consoleUrl: string; readonly appUrl: string };
  readonly name: string;
  drop(): Promise<void>;
}

export interface TestDatabaseOptions {
  /**
   * Own the database with an ordinary login made for it, as in production, instead of the admin
   * login, which is a superuser and so hides what row-level security or a missing right would stop.
   */
  readonly ordinaryOwner?: { readonly bypassRls: boolean };
}

/**
 * A fresh database for integration tests, with the platform roles and migrations.
 * EW_TEST_ADMIN_URL must point at a role that can create databases and roles
 * (default postgres://ew_owner:ew_owner_dev@localhost:55432/postgres, the local infra).
 */
export async function createTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const adminUrl = process.env['EW_TEST_ADMIN_URL'] ?? 'postgres://ew_owner:ew_owner_dev@localhost:55432/postgres';
  const name = `ew_test_${randomBytes(6).toString('hex')}`;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ew_app') THEN
        CREATE ROLE ew_app LOGIN PASSWORD 'ew_app_dev' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
      END IF;
    END $$`);
    for (const login of ['ew_system', 'ew_console'])
      await admin.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${login}') THEN
          CREATE ROLE ${login} LOGIN PASSWORD '${login}_dev' NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE;
        END IF;
      EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
      END $$`);
    if (options.ordinaryOwner) {
      const rls = options.ordinaryOwner.bypassRls ? 'BYPASSRLS' : 'NOBYPASSRLS';
      await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD 'ew_owner_dev' NOSUPERUSER ${rls} NOCREATEROLE NOCREATEDB`);
    }
    await admin.query(`CREATE DATABASE ${name}${options.ordinaryOwner ? ` OWNER ${name}` : ''}`);
    await admin.query(`GRANT CONNECT ON DATABASE ${name} TO ew_app, ew_system, ew_console`);
  } finally {
    await admin.end();
  }
  const ownerUrl = new URL(adminUrl);
  ownerUrl.pathname = `/${name}`;
  if (options.ordinaryOwner) {
    ownerUrl.username = name;
    ownerUrl.password = 'ew_owner_dev';
  }
  const as = (login: string): string => {
    const url = new URL(ownerUrl.toString());
    url.username = login;
    url.password = `${login}_dev`;
    return url.toString();
  };
  const urls = { ownerUrl: ownerUrl.toString(), systemUrl: as('ew_system'), consoleUrl: as('ew_console'), appUrl: as('ew_app') };
  const schemas = SchemaOwner.fromUrl(urls.ownerUrl);
  const db = TenantDatabase.fromUrls(urls.ownerUrl, urls.appUrl, schemas);
  await schemas.migrate();
  return {
    db,
    owner: schemas.pool,
    schemas,
    urls,
    name,
    async drop(): Promise<void> {
      await Promise.all([db.close(), schemas.close()]);
      const c = new Client({ connectionString: adminUrl });
      await c.connect();
      try {
        await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
        if (options.ordinaryOwner) await c.query(`DROP ROLE ${name}`);
      } finally {
        await c.end();
      }
    },
  };
}
