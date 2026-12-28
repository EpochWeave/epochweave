# @ew/runtime/server

The composition root shared by the API and the worker: one place that wires the database, access control, identity,
the logic engine, the change pipeline, records, status flows, workflows, the event bus and every command.
Framework-free; the apps add HTTP or loops on top.

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

## Layout

- `src/platform.ts`: `createPlatform`, which builds everything and hands it over
- `src/composition`: the parts of that wiring: the settings it starts from (`environment.ts`), each workspace's
  metadata (`workspace-view.ts`), the commands (`commands.ts`), what the composer builds on (`services.ts`)
- `src/saving`: what happens when a record is saved: `record-rules.ts` has the order of it, and each step has a file
  (values taken from links, numbers, currency conversion, calculations, capacity, working existing records out again)
- `src/workspace`: what belongs to one workspace: its set-up, deletion, notifications, sample data, sandboxes,
  the assistant's conversations, exports
- `src/extensions.ts`: a module's WebAssembly at its extension points

What staff do is in `@ew/runtime/console`; what can be installed is in `@ew/runtime/registry`.
