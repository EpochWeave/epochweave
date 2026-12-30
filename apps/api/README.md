# api

The HTTP shell (NestJS on Fastify): wiring and routes only. Behaviour lives in the platform
libraries; `src/platform.ts` wires them once without any framework.

| Route                                                             | What it does                                                     |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| `POST /v1/auth/sign-up`, `sign-in`, `sign-out`, `GET /v1/auth/me` | Accounts and sessions (rate limited)                             |
| `POST /v1/auth/invitations/accept`                                | Join a workspace with an invitation token                        |
| `POST /v1/workspaces/:id/commands/:name`                          | REST: any command, same validation and permissions as everywhere |
| `POST /v1/workspaces/:id/graphql`                                 | GraphQL over the workspace's generated schema                    |
| `POST /v1/workspaces/:id/mcp`                                     | MCP (JSON-RPC over HTTP): the commands as tools for AI clients   |
| `GET /v1/workspaces/:id/openapi.json`                             | OpenAPI 3.1 of the REST surface                                  |
| `GET /health/live`, `/health/ready`                               | Liveness and database readiness                                  |

Workspace routes take a member's session token or an agent token (`ewa_…`, made with the
`agents.create` command). Every command checks access through `@ew/platform/authz`.

Configuration (environment): `DATABASE_SYSTEM_URL`, `DATABASE_APP_URL`, `SCHEMA_URL` and
`SCHEMA_TOKEN` (or, in development, `DATABASE_OWNER_URL`), `OPENFGA_URL`,
`OPENFGA_STORE`, `OPENFGA_TOKEN`, `MODULE_REGISTRY`, `PORT`, `HOST`, `LOG_LEVEL`, `SECRETS_KEYS`,
`FX_FETCH`, `FX_PROVIDER_URL`. Accounts (ADR 0027): `WEB_URL`, `SMTP_URL` (required in production),
`MAIL_FROM`, `OIDC_PROVIDERS`. Limits (ADR 0028, per minute): `AUTH_RATE_LIMIT`,
`COMMAND_READ_RATE_LIMIT` (600), `COMMAND_WRITE_RATE_LIMIT` (120), `WORKSPACE_RATE_LIMIT` (3000),
`RATE_LIMIT_STORE` (`postgres`, shared by every instance, or `memory`). Module registry (ADR 0030):
`REGISTRY_PUBLIC_KEY` (PEM; `\n` accepted for newlines), to install approved versions. Uploads are
taken here; review and the signing key live with the operator console (`apps/admin-api`, ADR 0031). Run: `pnpm nx serve api`. Bundle: `pnpm nx build api`.
