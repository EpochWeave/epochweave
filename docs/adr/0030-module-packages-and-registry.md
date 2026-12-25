# 0030. Signed JSON module packages and a reviewed registry; modules free for now

Date: 2026-12-25. Status: accepted (owner's direction: free modules, one pull request for the
refactor, packages and marketplace). Security: needs human review before merge.

## Decision

- A package is one canonical JSON document (manifest, layer, WebAssembly files as base64), not an
  archive: no new dependency, readable, and its digest is stable.
- Ed25519 signatures from Node's crypto: the publisher signs every upload; the registry signs a
  version when a reviewer approves it. The platform installs registry-signed packages only. Our
  in-repository modules are trusted as part of the platform build.
- Packages carry data and WebAssembly only. Trusted server code stays in the platform build.
- The registry checks uploads with the platform's own checks by installing the package into a
  throwaway workspace. It never runs a publisher's test code: that would execute untrusted code on
  our servers. Publishers run their tests with `@ew/sdk/testing`.
- Pulling a version blocks new installs and upgrades and warns workspaces that have it; it never
  removes a module (and its data) from a workspace.
- No prices, billing or payouts until the owner decides them.

## Consequences

- One trust root to protect: the registry signing key (`REGISTRY_SIGNING_KEY`), kept out of code.
  Since ADR 0031 only the operator console's API holds it; the API and worker take the public key.
- A pulled version stays in the workspaces that have it until they upgrade or remove it.
