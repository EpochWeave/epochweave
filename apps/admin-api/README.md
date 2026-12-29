# admin-api

The operator console's API (ADR 0031, spec `docs/specs/operator-console.md`). Staff only: its own
accounts, sessions and routes. It composes the same platform as `apps/api` and `apps/worker`; the
customer API carries no staff routes.

- Sessions are an `HttpOnly; SameSite=Strict; Secure` cookie on `/v1` (30 minutes idle, 8 hours in
  all). Every request that changes something must send `X-EW-Staff: 1` and, when the browser sends
  an `Origin`, come from `ADMIN_WEB_URL`.
- Sensitive actions take a fresh authenticator `code`: suspending a workspace or publisher, pulling
  a version, revoking a publisher key, and every staff change.
- Every answer is `no-store`, unframeable and has a `default-src 'none'` CSP.

Configuration (environment): `DATABASE_SYSTEM_URL`, `DATABASE_APP_URL`, `SCHEMA_URL` and
`SCHEMA_TOKEN` (or, in development, `DATABASE_OWNER_URL`), `OPENFGA_URL`,
`OPENFGA_STORE`, `OPENFGA_TOKEN`, `SECRETS_KEYS` (required), `MODULE_REGISTRY`, `PORT` (3100),
`HOST` (127.0.0.1), `LOG_LEVEL`, `ADMIN_WEB_URL`, `REGISTRY_SIGNING_KEY` (approvals sign with it;
only this process holds it), `ADMIN_ALLOWED_IPS` (addresses or ranges, comma-separated),
`COOKIE_SECURE` (`false` only for local http), `SIGN_IN_RATE_LIMIT`.

Run: `pnpm nx serve admin-api`. First owner, on the server:
`pnpm nx run admin-api:create-owner --args="--email=you@company.com --name='Your Name'"` prints a
one-time link. Bundle: `pnpm nx build admin-api`.
