import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine, type EngineBackend } from '../application/engine';
import { createWasmBackend } from './wasm-backend';

/** Directory holding the built engine (pnpm kernel:build). Override with EW_KERNEL_PKG. */
export function enginePkgDir(): string {
  const fromEnv = process.env['EW_KERNEL_PKG'];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  return fileURLToPath(new URL('../../../kernel-rs/pkg/', import.meta.url));
}

export async function loadWasmBackend(dir = enginePkgDir()): Promise<EngineBackend> {
  const path = join(dir, 'ew-kernel.wasm');
  if (!existsSync(path)) throw new Error(`Engine not built: ${path} missing. Run pnpm kernel:build.`);
  return createWasmBackend(readFileSync(path));
}

/**
 * Development only: run the same engine core as a command-line program, for machines where the
 * wasm32 Rust target cannot be installed. Enabled only by EW_ENGINE_DEV_CLI; CI and production
 * always use WebAssembly.
 */
export function loadDevCliBackend(path: string): EngineBackend {
  if (!existsSync(path))
    throw new Error(`EW_ENGINE_DEV_CLI points to ${path}, which does not exist. Run node libs/kernel/kernel-rs/build.mjs --dev-cli.`);
  return {
    name: 'dev-cli',
    calculate(op: string, inputJson: string): string {
      const r = spawnSync(path, [op], { input: inputJson, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      if (r.status !== 0) throw new Error(`development engine failed: ${r.stderr}`);
      return r.stdout;
    },
  };
}

/** Create the engine for a Node process: WebAssembly, the same file browsers and devices run. */
export async function createNodeEngine(): Promise<Engine> {
  const dev = process.env['EW_ENGINE_DEV_CLI'];
  const backend = dev !== undefined && dev !== '' ? loadDevCliBackend(dev) : await loadWasmBackend();
  const engine = new Engine(backend);
  engine.assertAbi();
  return engine;
}
