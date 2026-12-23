# @ew/platform/connections

Workspace connections to outside systems: web APIs (base URL and auth scheme) and SMTP. Secrets
are sealed with `@ew/platform/secrets`, write-only, and added to requests here. Every request goes
through `safeRequest`: https only, private and reserved addresses refused after DNS, the vetted
address pinned, redirects re-checked (credentials dropped across hosts), time and size capped.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib
