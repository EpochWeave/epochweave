# @ew/runtime/wasm-host

Sandboxed code ([ADR 0013](../../../docs/adr/0013-sandboxed-code.md); authors: [docs/extensions.md](../../../docs/extensions.md)).

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

- `PluginHost`: Extism plugins in worker threads. Checks the checksum, refuses imports other than
  the Extism kernel and `ew_log`/`ew_model`/`ew_records`, caps memory by rewriting the module's
  memory section, stops calls at their deadline, one instance per cache key (workspace and module).
- `CodeRunner`: JavaScript in QuickJS (WebAssembly) for workflow code steps: memory limit,
  interrupt at the deadline, no platform globals, JSON in and out.
- `inspectWasm`, `pluginProblems`, `capMemory`: the binary checks, usable on their own.
