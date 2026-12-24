# @ew/platform/change-pipeline

The single path for every metadata change, whoever makes it: a person, the AI, a module install.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib, expose:composer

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
new, fully checked version. Storage is a port (`MetadataStore`); `MemoryMetadataStore` is for tests,
the Postgres store arrives with the data layer. Module metadata comes through `ModuleLayers`
(`registryModuleLayers` in @ew/runtime/module-host).

Not yet: database DDL planning and lint (with the data layer), sandbox copies for trial runs.
