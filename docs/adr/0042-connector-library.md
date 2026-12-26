# 0042. A library of common connectors arrives in the console as drafts

Date: 2026-12-26. Status: accepted (owner's direction 2026-12-26: add common connectors to the
console, not published; credentials are configured later).

## Context

Connectors are made, tested and published by staff in the console (ADR 0039). The console started
empty, so every common service (M-Pesa, Slack, Gmail and the rest) had to be written by hand
before it could be tested. Files at the top of `connectors/` are loaded as published connectors
by installs without a console, so dropping definitions there would publish them unchecked.

## Decisions

1. **The library lives in `connectors/library/`.** One JSON definition per connector, in the
   same schema as any other. The folder is below `connectors/`, so the API and worker never load
   it as published.
2. **The console adds them as drafts.** When admin-api starts it reads the library
   (`CONNECTOR_LIBRARY_DIR`, default `connectors/library`) and saves each definition as a draft
   with no staff author. Nothing is published, signed or shown to workspaces until staff test
   and publish it as usual.
3. **Each key is added once.** `ew.registry_library_seeded` records the keys and the digest that
   was added. A key already in the registry is recorded and left alone. A draft staff delete is
   not added again.
4. **Untouched drafts follow the library.** When a library file changes and its key still has
   only the draft that was added, unchanged by staff, that draft is replaced by the new file.
   A draft staff edited, or any key with a published or reviewed version, is left alone.
5. **No secrets in the library.** Keys, tokens and passkeys are fields a workspace fills in when
   it connects. OAuth client ids and secrets are set per connector in the console (sealed) or in
   `CONNECTOR_OAUTH_APPS`, never in the files.
6. **Real logos, kept in the repo.** Official connectors show the service's own logo, not an
   initial. Each is an SVG in `connectors/library/logos/` (under 20 KB, no scripts or outside
   references; all 28 come to under 50 KB), built into the definition as a data URI when the
   console adds it. The logo then travels inside the signed package, and workspaces load nothing
   from outside, which works for closed self-hosted networks and avoids linking to sites that
   move. Sources are recorded in `logos/SOURCES.md`.
7. **Checked in CI.** A test runs every library file through `checkConnectorDefinition` and checks its logo.

## Consequences

- A fresh console starts with about thirty drafts ready to test with real accounts.
- Library definitions were written from public API documentation and have not been run against
  the real services; each needs a test with real credentials before it is published.
- Requests that need bodies other than JSON or forms (file uploads, raw MIME) are not possible yet,
  so those actions are left out.
