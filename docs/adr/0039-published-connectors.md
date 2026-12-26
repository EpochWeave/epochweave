# 0039. Connectors are written, tested and published in the console; workspaces connect

Date: 2026-12-26. Status: accepted, pending human review (owner's direction 2026-12-26: "we should
be the one creating connectors and configuring them and testing them before publish to
marketplace", "connectors should be marketplace where developers can create and publish just like
modules then we approve"). Refines ADR 0038. Touches signing, secrets and staff powers: needs
human approval before merge.

## Context

ADR 0038 let workspaces write their own connectors and kept platform OAuth apps in the
environment. The owner wants connectors to be a product of EpochWeave and of reviewed developers:
everyday users only connect (sign in, paste a key), and nothing reaches them untested.
Self-hosted installs must be able to do the same on their side.

## Decisions

1. **The connector registry.** Connectors are a second kind of marketplace listing beside modules,
   with their own tables (`ew.registry_connectors`, `ew.registry_connector_versions`). A version is
   a signed package (`ewconn/1`: the definition, its digest, signatures) using the same Ed25519
   helpers as module packages (ADR 0030), now generic over what a package holds.
2. **Two ways in, one gate.** Staff write connectors in the console (by hand, or imported from an
   API description or a connector file) as drafts. Developers of a marketplace publisher sign a
   package with `ew-module connector pack` and upload it with their publishing token; it waits for review. Either
   way, a version reaches workspaces only after staff with `connectors.manage` ran a passing test
   of that exact version in the console and published (staff drafts) or approved (uploads) it; the
   registry then signs it. Rejecting and pulling work as for modules; a pulled version keeps
   working for connections that use it and is offered to nobody new.
3. **Tests without storing anything.** The console's test runs the version against the real
   service with credentials typed for that test only (for sign-in connectors, a token pasted for
   the test). Nothing is saved but the result and who ran it. The same trial code runs in
   `ew-module connector test` on a developer's machine.
4. **OAuth apps live in the console.** Staff set each connector's client id and secret; the secret
   is sealed with the platform's secret keys and never shown again. `CONNECTOR_OAUTH_APPS` stays as
   a fallback for installs without a console.
5. **Connections stay on their version.** A connection records the version it was made with; a
   newer published version is offered as an upgrade, never applied by itself.
6. **Workspace connectors are off by default.** Writing a workspace's own connector is behind the
   platform switch `workspaceConnectors`, off unless staff turn it on for the platform or for one
   workspace. Switches gain a default and per-workspace "on" overrides.
7. **Self-hosted installs run their own console.** The console ships with the platform, so a
   self-hosted operator is its own staff: they add connectors from connector files (such as those
   EpochWeave publishes), test and publish them with their own registry key, and set their own
   OAuth apps (their sign-in return address is their own domain). Installs without the console
   use the `connectors/` folder and `CONNECTOR_OAUTH_APPS`, and workspaces can still bring their
   own OAuth app.

## Consequences

- One more thing staff own: every published connector has someone who tested it.
- A connector whose test needs an account EpochWeave does not have cannot be approved; that is on
  purpose.
- Self-hosted installs do not receive EpochWeave's connectors automatically; they add them.
