import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { TenantDatabase } from './database';

export interface TestDatabase {
  readonly db: TenantDatabase;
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
    if (options.ordinaryOwner) {
      const rls = options.ordinaryOwner.bypassRls ? 'BYPASSRLS' : 'NOBYPASSRLS';
      await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD 'ew_owner_dev' NOSUPERUSER ${rls} NOCREATEROLE NOCREATEDB`);
    }
    await admin.query(`CREATE DATABASE ${name}${options.ordinaryOwner ? ` OWNER ${name}` : ''}`);
    await admin.query(`GRANT CONNECT ON DATABASE ${name} TO ew_app`);
  } finally {
    await admin.end();
  }
  const ownerUrl = new URL(adminUrl);
  ownerUrl.pathname = `/${name}`;
  if (options.ordinaryOwner) {
    ownerUrl.username = name;
    ownerUrl.password = 'ew_owner_dev';
  }
  const appUrl = new URL(ownerUrl.toString());
  appUrl.username = 'ew_app';
  appUrl.password = 'ew_app_dev';
  const db = TenantDatabase.fromUrls(ownerUrl.toString(), appUrl.toString());
  await db.migrate();
  return {
    db,
    name,
    async drop(): Promise<void> {
      await db.close();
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
