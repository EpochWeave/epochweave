# 0004. Layered metadata

Status: Accepted, approved by the owner on 2026-12-24. Date: 2026-12-20.

## Context

Workspaces must customize what modules ship (fields, views, rules, flows) and still take module
upgrades without losing those customizations.

## Decision

- Every customizable thing is a component with a stable id (`object:ns.key`, `field:ns.obj.key`,
  `view:...`, `rule:...`, `flow:...`, `workflow:...`) and typed props (@ew/shared/contracts).
- Layers stack platform -> modules (dependency order) -> tenant. A layer either `define`s a
  component (first definition wins; later ones are reported) or `patch`es it.
- Ownership per property: `locked` (only the defining layer), `customizable` (higher layers may
  override), `tenantOwned` (tenant value wins, including across upgrades). Structural props (keys,
  types, relation targets, owning object) are always locked.
- View/form `elements` merge element by element by id; `removeElements` removes ids.
- Module upgrades use a three-way merge (old module layer, new module layer, tenant layer) that
  reports conflicts with stable keys for the owner to resolve (`mergeUpgrade`).
- Resolution is pure and deterministic (@ew/platform/layering); persisted metadata versions and
  caching come with the change pipeline (WP-06) and data layer (WP-07).

## Consequences

- Removing a layer (uninstalling a module, reverting a tenant change) reveals what is below.
- A rule pack can supersede or a tenant can disable a module's rule by patching `enabled`.
