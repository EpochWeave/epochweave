# @ew/platform/identity

Accounts, workspaces, memberships and roles, invitations and sessions.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

- Passwords: Argon2id; at least 12 characters, not containing the email's name. Sign-in gives the
  same answer, in about the same time, for an unknown email and a wrong password.
- Tokens (sessions, invitations) are random, returned once, stored only as SHA-256 hashes.
  Sessions last 14 days and can be revoked.
- Roles: owner, admin, member, viewer. Owners and admins manage members; only owners grant or
  remove ownership; a workspace always keeps an owner.
- Invitations belong to one workspace (row-level security), are bound to an email, single use and
  expire after 7 days.
- Migrations: `IDENTITY_MIGRATIONS` (run after `PLATFORM_MIGRATIONS`).

Not yet: OIDC single sign-on, password reset, multi-factor authentication, rate limits (API layer).
