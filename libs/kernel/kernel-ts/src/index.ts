/**
 * Public API of @ew/kernel: typed bindings to the logic engine.
 * The engine evaluates calculation models (data); it holds no business logic.
 * Server code uses createNodeEngine(); browsers and devices use createWasmBackend() with the .wasm bytes.
 */
export { Engine, EngineError } from './application/engine';
export { createNodeEngine } from './infrastructure/node-loader';
export { money, isMoney } from './domain/model';
export type * from './domain/model';
