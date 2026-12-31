# 0005. Rust kernel build: one crate, native addon and WASM

Date: 2026-12-20. Status: superseded by [0009](0009-logic-engine.md).

## Context

Money calculations must give identical results on the server and on offline devices.

## Decision

- One Rust core crate (libs/kernel/kernel-rs/core) with a JSON-in/JSON-out `calculate(op, input)`
  entry point. Integers are i128 minor units, passed across the boundary as decimal strings.
- Two thin targets: `wasm` (plain C ABI: `ew_alloc`, `ew_free`, `ew_calculate` returning a packed
  pointer/length) and `node` (napi-rs 3 addon). `build.mjs` builds both into `pkg/`.
- @ew/kernel (kernel-ts) loads the native addon when present and falls back to WASM; parity tests
  run every golden vector and 300 random documents on both and require identical output.
- Windows with the GNU Rust toolchain: N-API symbols are linked through an import library generated
  from node.exe with llvm-mingw's gendef and llvm-dlltool (Apache-2.0). Only dlltool goes on PATH,
  so rustc keeps its own self-contained linker. Linux and macOS need nothing extra.

## Consequences

- An ABI version (`abi.version`) guards against mismatched binaries.
- Developers need rustup and the wasm32-unknown-unknown target; Windows developers also need
  llvm-mingw (path in `EW_LLVM_MINGW`, default ~/.local/llvm-mingw).
