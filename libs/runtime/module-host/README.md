# @ew/runtime/module-host

Finds, checks and installs modules.

- **Where modules come from:** the `modules/` folder in development, signed packages from the registry in production.
- **Installing:** `planInstall` works out which other modules are needed and in what order. Every package is checked again at that moment,
  also when it was checked before.
- **Trust:** a module made by a partner may contain only data and sandboxed code. Packages are signed, and a changed one is refused.
- `packModule`, `signPackage` and `verifyPackage` are what the `ew-module` command uses. Connectors and interfaces are packed the same way.

Decisions: [ADR 0003](../../../docs/adr/0003-modules-installed-from-registry.md),
[ADR 0030](../../../docs/adr/0030-module-packages-and-registry.md).
