# @ew/runtime/server

The composition root shared by the API and the worker: one place that wires the database, access control, identity,
the logic engine, the change pipeline, records, status flows, workflows, the event bus and every command.
Framework-free; the apps add HTTP or loops on top.

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

## Layout

- `src/platform.ts`: `createPlatform`, which builds everything and hands it over
- `src/composition`: the parts of that wiring
- `src/saving`: what happens when a record is saved: values taken from links, calculations, capacity, working
  existing records out again
- `src/workspace`: what belongs to one workspace: its set-up, deletion, notifications, sample data, sandboxes,
  the assistant's conversations, exports
- `src/extensions.ts`: a module's WebAssembly at its extension points

What staff do is in `@ew/runtime/console`; what can be installed is in `@ew/runtime/registry`.
