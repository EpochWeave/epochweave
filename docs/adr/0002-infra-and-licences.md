# 0002. Infrastructure choices and the licence allowlist

Date: 2026-12-20. Status: accepted.

## Context

The product is closed-source SaaS. AGPL/GPL components would force source disclosure or
complicate distribution of the offline app.

## Decision

- Allowlist: MIT, MIT-0, Apache-2.0, BSD-2/3-Clause, 0BSD, ISC, MPL-2.0, BlueOak, CC0, Unlicense,
  Python/PSF, Zlib, CC-BY-4.0 (data only). `pnpm check:licenses` fails on anything else unless it is
  listed with a reason in tools/scripts/license-exceptions.json.
- Local infra (infra/compose.yml): PostgreSQL 17 (logical WAL for PowerSync), Valkey 8 instead of
  Redis (Redis 7.4+ is not on the allowlist), OpenFGA, ClickHouse, PowerSync. (Restate was removed
  by [0012](0012-workflows-on-postgres.md).)
- MinIO is excluded (AGPL). Object storage is any S3-compatible service, configured per environment.

## Consequences

- Valkey speaks the Redis protocol, so ioredis works unchanged.
- Services run on high ports (55432, 56379, 58080, ...) to avoid clashing with developer machines.
- Valkey, ClickHouse and PowerSync were taken out of the local stack on 2026-12-31: nothing used them. Rate limits are kept in Postgres
  ([0028](0028-shared-rate-limits.md)), reports read Postgres directly, and the app works online only.
