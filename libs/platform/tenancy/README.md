# @ew/platform/tenancy

Tenant context, row-level security, per-tenant schemas and platform migrations.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

- `TenantDatabase` holds two pools: **owner** (migrations, metadata-driven DDL) and **app** (the
  runtime role `ew_app`: no BYPASSRLS, owns nothing).
- `withTenant(tenantId, fn)` runs `fn` in one transaction with `app.tenant_id` set; every
  tenant-owned table has a forced row-level security policy on it, so a missing or wrong tenant
  sees nothing and cannot write.
- `provisionTenant` creates the workspace row and its own schema `t_<id>` for records.
- `migrate()` applies `PLATFORM_MIGRATIONS` once each, under an advisory lock.
- `createTestDatabase()` gives integration tests a fresh database (needs `EW_TEST_ADMIN_URL`,
  default the local infra on port 55432).
