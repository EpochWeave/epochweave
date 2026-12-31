# Module packages and the marketplace

How a module made outside this repository is packed, signed, reviewed and installed. Modules are free; there are no prices, billing or
payouts. Decision: [ADR 0030](../adr/0030-module-packages-and-registry.md).

## Who does what

- A **developer** writes a module in their own repository with `@ew/sdk`, tests it with
  `@ew/sdk/testing` (models with `createTestWorkspace`, records and workflows with
  `createScenario`), then packs, signs and publishes it with the `ew-module` command.
- The **registry** (part of the platform) checks each upload, keeps every version, and lists
  approved ones.
- A **reviewer** (staff of the operator console, ADR 0031) approves, rejects or pulls versions.
- A **workspace** installs from Settings > Modules, through the change pipeline as always.

## Packages

- One JSON file (`<key>-<version>.ewpkg`): `{ format: "ewpkg/1", manifest, layer, files }`, where
  `files` holds the package's WebAssembly plugins by path, base64. No server code: modules that
  ship trusted server code are part of the platform build, not packages.
- Its **digest** is SHA-256 over the canonical JSON of format, manifest, layer and files.
- **Signatures** sit beside the package: `{ package, digest, signatures: [{ role, keyId,
signature }] }`, Ed25519 over the digest. `publisher` is the developer's key; `registry` is ours,
  added when a version is approved. A key's id is the first 16 hex characters of the SHA-256 of its
  public key.
- The platform installs a package only with a valid registry signature over a digest that matches
  its contents. The development registry (`modules/` in this repository) is trusted because it is
  built with the platform.

## Publishing

- A developer becomes a **publisher**: a name, the people who may publish for it, and its public
  keys. A module key belongs to the first publisher that publishes it.
- Upload checks, in order: the envelope parses; the digest matches; a publisher signature from one
  of the publisher's keys verifies; the module validates (manifest, layer, tier rules: partner
  packages carry data and WebAssembly only); the version is new and higher than the last one; and
  the module installs into a throwaway workspace with every check of the change pipeline
  (references, types, model examples). Any failure: refused with the reasons, nothing kept.
- A passing upload waits for review. Versions never change once uploaded.

## Review

- Reviewers see the waiting versions with the check report and what the module may do: objects it
  adds, other modules it changes, WebAssembly extension points, events it publishes and listens to.
- **Approve**: the registry signs it; it is listed. **Reject**: with a reason the publisher sees.
  **Pull** an approved version: new installs and upgrades to it are refused, and workspaces that
  have it see the reason in Settings > Modules. Nothing is removed from a workspace.
- Reviewers are staff of the operator console (ADR 0031), never anyone in a workspace. Review, inviting
  publishers, verification and featuring moved there; see `docs/specs/operator-console.md`.

## The marketplace (Settings > Modules)

- Every approved module, free: Official (EpochWeave), Verified (a publisher we checked) and
  Community (reviewed, by anyone else), with categories and search.
- A module's page shows its publisher, label, what it may do, versions and a notice when a version
  was pulled. Install, upgrade and remove work as before.

## Acceptance

- A module packed, signed and published by a test publisher passes the checks, waits, is approved,
  appears in the catalog, and installs into a workspace; its records work.
- A tampered package, a wrong key, a reused version or a lower one, a module that fails the
  pipeline, a partner package with server code: each refused with its reason.
- A pulled version cannot be installed; a workspace that has it sees why.
- An unsigned or registry-unsigned package is never installed.
