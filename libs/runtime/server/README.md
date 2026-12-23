# @ew/runtime/server

The composition root shared by the API and the worker: one place that wires the database,
access control, identity, the logic engine, the change pipeline, records, status flows,
workflows, the event bus and every command. Framework-free; the apps add HTTP or loops on top.

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib
