# @ew/sdk

What a module is written with. A module uses this and nothing else of the platform, so the platform can change without breaking it.

- `@ew/sdk`: `defineModule` and the types of everything a module can hold.
- `@ew/sdk/testing`: installs a module the way a workspace does. `createTestWorkspace` is enough for calculations; `createScenario` gives a
  real database with people and roles, for records, stages and workflows.

How to write a module: [docs/modules.md](../../docs/modules.md).
