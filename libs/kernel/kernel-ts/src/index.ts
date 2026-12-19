/**
 * Public API of @ew/kernel: typed bindings to the Rust calculation kernel.
 * Server code uses createNodeKernel(); browsers and devices use createWasmBackend() with the .wasm bytes.
 */
export { Kernel, KernelError } from './application/kernel';
export type { KernelBackend } from './application/kernel';
export { createWasmBackend } from './infrastructure/wasm-backend';
export { createNodeKernel, loadNativeBackend, loadWasmBackend, kernelPkgDir, nativeAddonPath } from './infrastructure/node-loader';
export { KERNEL_OPS, KERNEL_ABI } from './domain/ops';
export type * from './domain/ops';
