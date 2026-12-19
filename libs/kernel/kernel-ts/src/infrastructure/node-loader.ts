import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, type KernelBackend } from '../application/kernel';
import { createWasmBackend } from './wasm-backend';

/** Directory holding the built artifacts (pnpm kernel:build). Override with EW_KERNEL_PKG. */
export function kernelPkgDir(): string {
  const fromEnv = process.env['EW_KERNEL_PKG'];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  return fileURLToPath(new URL('../../../kernel-rs/pkg/', import.meta.url));
}

export function nativeAddonPath(dir = kernelPkgDir()): string {
  return join(dir, `ew-kernel.${process.platform}-${process.arch}.node`);
}

interface NativeAddon {
  calculate(op: string, input: string): string;
}

function isNativeAddon(x: unknown): x is NativeAddon {
  return typeof x === 'object' && x !== null && typeof (x as { calculate?: unknown }).calculate === 'function';
}

/** Load the native addon for this platform, or null when it has not been built here. */
export function loadNativeBackend(dir = kernelPkgDir()): KernelBackend | null {
  const path = nativeAddonPath(dir);
  if (!existsSync(path)) return null;
  const mod: unknown = createRequire(import.meta.url)(path);
  if (!isNativeAddon(mod)) throw new Error(`${path} is not a kernel addon`);
  return { name: 'native', calculate: (op, input) => mod.calculate(op, input) };
}

export async function loadWasmBackend(dir = kernelPkgDir()): Promise<KernelBackend> {
  const path = join(dir, 'ew-kernel.wasm');
  if (!existsSync(path)) throw new Error(`Kernel not built: ${path} missing. Run pnpm kernel:build.`);
  return createWasmBackend(readFileSync(path));
}

/**
 * Create the kernel for a Node process: the native addon when present (fastest), otherwise WASM.
 * Both produce identical results (enforced by the parity suite).
 */
export async function createNodeKernel(prefer: 'native' | 'wasm' = 'native'): Promise<Kernel> {
  const backend = prefer === 'native' ? (loadNativeBackend() ?? (await loadWasmBackend())) : await loadWasmBackend();
  const kernel = new Kernel(backend);
  kernel.assertAbi();
  return kernel;
}
