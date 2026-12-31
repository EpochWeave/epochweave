# @ew/platform/change-pipeline

The single path for every metadata change, whoever makes it: a person, the AI, a module install.

A change set (`@ew/shared/contracts` `ChangeSetInput`) is checked against the whole workspace as it
would be after the change:

1. the change set itself (schema);
2. layering rules: duplicate definitions, patches of missing components, locked properties;
3. every effective component against its schema;
4. references: fields and views to objects and fields, flows to validation models;
5. every affected calculation model: the logic engine type-checks it and runs all its examples;
6. module operations: install, upgrade (three-way merge; conflicts need `keepTenant` or
   `takeModule`), uninstall (refused while another module requires it);
7. data loss: removing objects or fields needs `approveDestructive`.

Nothing is stored unless the report has no error. Each applied change set becomes the next version
(optimistic concurrency, actor and source recorded); `rollback` restores an earlier version as a
new, fully checked version. Versions are kept in Postgres; `MemoryMetadataStore` is for tests. Module metadata comes through `ModuleLayers`
(`registryModuleLayers` in @ew/runtime/module-host).

The tables of the workspace are changed in the same step as its set-up, by the schema service
([ADR 0052](../../../docs/adr/0052-one-owner-of-the-tables.md)). Bigger changes can be tried in a sandbox first
([docs/specs/sandboxes.md](../../../docs/specs/sandboxes.md)).
