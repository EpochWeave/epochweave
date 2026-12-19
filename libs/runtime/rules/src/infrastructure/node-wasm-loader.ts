import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { ExpressionBackend } from '../application/expression-backend';
import { createWasmExpressionBackend, type ZenWasmModule } from './wasm-backend';

export function rulesPkgDir(): string {
  const env = process.env['EW_RULES_PKG'];
  return env !== undefined && env !== '' ? env : fileURLToPath(new URL('../../pkg/', import.meta.url));
}

function isGlue(x: unknown): x is ZenWasmModule {
  return typeof x === 'object' && x !== null && typeof (x as { zen_eval?: unknown }).zen_eval === 'function' && typeof (x as { initSync?: unknown }).initSync === 'function';
}

/** Load the WASM expression backend inside Node (used by the parity suite and offline simulations). */
export async function loadWasmExpressionBackend(dir = rulesPkgDir()): Promise<ExpressionBackend> {
  const gluePath = join(dir, 'ew_zen.js');
  const wasmPath = join(dir, 'ew_zen_bg.wasm');
  if (!existsSync(gluePath) || !existsSync(wasmPath)) throw new Error(`ZEN WASM not built in ${dir}. Run pnpm nx build runtime-rules.`);
  const glue: unknown = await import(pathToFileURL(gluePath).href);
  if (!isGlue(glue)) throw new Error(`${gluePath} is not the ZEN glue module`);
  return createWasmExpressionBackend(glue, readFileSync(wasmPath));
}
