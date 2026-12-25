# admin

The operator console's web app (ADR 0031, spec `docs/specs/operator-console.md`): staff sign in with
a password and an authenticator code, then work on clients, support access, module review,
publishers, staff and the action log. Built from `@ew/ui/components` like the customer app.

It is served from the same origin as `apps/admin-api` (a proxy in production; Vite forwards `/v1`
in development, `EW_ADMIN_API_URL`), so the strict same-site session cookie works and nothing needs
CORS. Invite links carry their token in the fragment, read once and removed from the address.

Run: `pnpm nx serve admin` (port 5174). Bundle: `pnpm nx build admin`.
