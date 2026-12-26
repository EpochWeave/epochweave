# @ew/platform/connections

Workspace connections to outside systems: web APIs (base URL and auth scheme) and SMTP. Secrets
are sealed with `@ew/platform/secrets`, write-only, and added to requests here. Every request goes
through `safeRequest`: https only, private and reserved addresses refused after DNS, the vetted
address pinned, redirects re-checked (credentials dropped across hosts), time and size capped.

Connectors (ADR 0038) live here too:

- `domain/template.ts`: `{{ expression }}` templates (paths, `+`, `??`, fixed functions).
- `domain/connector-check.ts`: `checkConnectorDefinition`, the full check with each problem's place.
- `domain/connector-request.ts`: inputs, vars, requests, results and items.
- `domain/openapi-import.ts` and `infrastructure/openapi-source.ts`: OpenAPI 3 and Swagger 2 import.
- `infrastructure/connector-store.ts`: platform connectors (JSON files) and workspace connectors.
- `infrastructure/connector-runtime.ts`: checks connections, signs in (OAuth with PKCE, client
  credentials, token exchange), runs actions and trigger requests, reads webhook deliveries.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib
