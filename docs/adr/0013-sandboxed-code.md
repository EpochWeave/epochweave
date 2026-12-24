# 0013. Sandboxed code: Extism plugins at extension points, QuickJS for code steps

Status: Accepted, approved by the owner on 2026-12-24. Date: 2026-12-23. Touches the sandbox: needs human approval
before merge (AGENTS.md).

## Context

Partner modules may ship no server code, only Wasm at released extension points (ADR 0003).
Workflows need a "code" step that workspaces write themselves. Both run untrusted code next to
other tenants' data.

## Decision

1. **Extension plugins run on Extism** (`@extism/extism`, BSD-3-Clause), so authors can use any
   Extism PDK (Rust, Go, JS, ...). Pinned to 2.0.0-rc13, the version npm marks `latest`; it is
   wrapped by `PluginHost`, so it can be replaced.
2. **We enforce the limits ourselves** where the SDK does not:
   - calls run in a worker thread and are stopped at their deadline (Extism `timeoutMs`);
   - Extism's `maxPages` does not cap a plugin's own memory, so the host **rewrites the module's
     memory section** to a declared maximum before loading it; the engine then refuses to grow past
     it, whatever the plugin was built with;
   - no WASI, no files, no network; imports other than the Extism kernel and our three host
     functions are refused; shared and 64-bit memories are refused;
   - the file must match the SHA-256 in the manifest;
   - outputs are capped (1 MB) and checked against the extension point's contract;
   - instances are per workspace and module version, so no plugin state crosses workspaces.
3. **Host functions are scoped to each call** (the caller, the workspace, the objects the extension
   declared): `ew_log`, `ew_model` (evaluate a workspace model), `ew_records` (read declared
   objects with the caller's access). Plugins write nothing; they return values.
4. **Extension points** (v1): `record.prepare` (values to set before a save), `record.validate`
   (errors), `workflow.step` (a step type). Order on save: prepare, flows and validation models,
   validate.
5. **Workflow code steps run JavaScript in QuickJS compiled to WebAssembly**
   (`quickjs-emscripten-core`, MIT): no build step for workspaces; memory limit, interrupt at the
   deadline, no platform globals. QuickJS checks the deadline only between operations (a test
   overran it by seconds on a slow machine), so code runs in a worker thread that is terminated
   250 ms past the deadline: the deadline is hard. Declared outputs are type-checked and usable in
   formulas.

## Consequences

- Plugin authors build with an Extism PDK; they need not set a memory maximum (the host does).
- The Extism JS SDK is a release candidate with no release since May 2025; revisit if it stays
  unmaintained (the `PluginHost` interface is the seam).
- More extension points (e.g. computed fields, document rendering) are added as versioned
  contracts when needed.
