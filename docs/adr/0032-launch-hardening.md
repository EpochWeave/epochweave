# 0032. Launch hardening: cookie sessions for the web app, bounded requests, locked accounts, append-only history

Date: 2026-12-25. Status: accepted (owner's direction 2026-12-25: "harden things"). Security:
needs human review before merge.

## Decision

- **Web sessions live in an HTTP-only cookie.** The web app sends `X-EW-Session: cookie` on every
  request. Sign-in answers then set `ew_session` (HttpOnly, SameSite=Strict, Path=/v1, Secure) and
  leave the token out of the body; page scripts never see it. The API honours the cookie only with
  that header, which a cross-site page cannot send without a CORS preflight the API never grants,
  and refuses cookie changes from any other `Origin`. API clients and agents keep
  `Authorization: Bearer`. A token stored by an earlier version is removed on load.
- **Every API answer carries security headers**: no-store, nosniff, frame DENY, no referrer, a
  `default-src 'none'` CSP and, over HTTPS, HSTS. Each answer has an `X-Request-Id` (a proxy's id
  is kept when it looks like one).
- **Requests are bounded.** Clients get 30 s to send a request; bodies stay at 2 MB. GraphQL
  documents are capped at 5,000 tokens, 8 levels and 300 fields (aliases and fragments counted),
  checked before anything runs. Unexpected errors show a generic message and are logged in full.
- **The database bounds waits.** Runtime statements stop after 60 s, idle open transactions after
  60 s, and connecting gives up after 10 s. The owner pool has no statement limit (migrations wait
  on a lock) but ends idle transactions after 5 minutes.
- **Password sign-in pauses after 10 wrong passwords in a row** for 15 minutes, whichever address
  they come from. A password reset lifts the pause; single sign-on is unaffected. The existing
  per-address limit stays.
- **The record history is append-only for every role.** A trigger refuses updates, deletes and
  truncation of `ew.audit_log`; deleting a whole workspace (sandboxes) marks its transaction to
  remove that workspace's rows only.
- **Production refuses unsafe settings**: plain-HTTP cookies or web address, no secret keys, no
  mail server, in-memory rate limits, database URLs without passwords, private-network access.
- **Logs redact credentials**: authorization and cookie headers, passwords, tokens, secrets,
  challenges and confirm codes.
- **CSV exports defuse formulas**: text starting with `=`, `+`, `-`, `@`, tab or carriage return
  gets a leading apostrophe; plain numbers stay numbers.
- **Dependencies**: `axios` is pinned to a patched release under `@openfga/sdk`; CI fails on high
  or critical advisories in runtime dependencies.
- Both APIs share these pieces through `@ew/runtime/http`.

## Consequences

- The web app must be served from the API's origin (a reverse proxy in production, the Vite proxy
  in development); cross-origin hosting of the web app would need a deliberate CORS decision.
- A long report that needs more than a minute of database time fails instead of holding a
  connection; such reports belong to WP-28's precomputed tables.
- An attacker who knows an email can pause its password sign-in for 15 minutes; the owner can still
  reset the password or use single sign-on. The pause message reveals that the account exists,
  which the per-address limit makes slow to exploit.
- Still open for WP-31: load tests, backups and restore drills, metrics and tracing, a narrower
  database login for the worker and console, and the outside security review before launch.
