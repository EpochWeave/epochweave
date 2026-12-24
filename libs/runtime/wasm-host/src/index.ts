/**
 * Public API of @ew/runtime/wasm-host: sandboxed code. Extension plugins (Extism, any language)
 * run in worker threads with capped memory, deadlines and scoped host functions; workflow code
 * steps run JavaScript in QuickJS compiled to WebAssembly.
 */
export { inspectWasm, pluginProblems, capMemory, ALLOWED_IMPORT_MODULES } from './domain/wasm-binary';
export type { WasmInfo } from './domain/wasm-binary';
export { PluginHost, HOST_FUNCTIONS } from './infrastructure/plugin-host';
export type { CallScope, HostServices, PluginSource } from './infrastructure/plugin-host';
export { CodeRunner } from './infrastructure/code-runner';
export type { CodeLimits } from './infrastructure/code-runner';
