# fixture-wasm

Test fixture: a partner module whose logic is a Wasm plugin (`src/plugin.wat`, built to
`src/plugin.wasm` by `node tools/scripts/build-fixture-wasm.mjs`) at the record.prepare,
record.validate and workflow.step extension points.
