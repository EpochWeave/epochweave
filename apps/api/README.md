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

Configuration (environment): `DATABASE_OWNER_URL`, `DATABASE_APP_URL`, `OPENFGA_URL`,
`OPENFGA_STORE`, `OPENFGA_TOKEN`, `MODULE_REGISTRY`, `PORT`, `HOST`, `LOG_LEVEL`, `AUTH_RATE_LIMIT`. Run: `pnpm nx serve api`. Bundle: `pnpm nx build api`.
