# @ew/runtime/registry

The catalogue of what a workspace can install: modules, connectors and interfaces, each with versions and a review.

A version is uploaded, reviewed by staff in the console, signed and then offered. A published version never changes; a bad one is pulled.
The signing key is only with the console's API. At start, the console also adds the connectors in `connectors/library` as drafts.

Decisions: [ADR 0030](../../../docs/adr/0030-module-packages-and-registry.md),
[ADR 0039](../../../docs/adr/0039-published-connectors.md), [ADR 0051](../../../docs/adr/0051-interface-packages.md).
