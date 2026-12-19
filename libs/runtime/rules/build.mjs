#!/usr/bin/env node
// Builds the ZEN expression WASM (zen-wasm crate) and its JS glue into libs/runtime/rules/pkg/.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const crate = join(here, 'zen-wasm');
const env = { ...process.env };
const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
env[key] = [join(homedir(), '.cargo', 'bin'), env[key] ?? ''].join(delimiter);
const run = (cmd, args, cwd) => {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd, stdio: 'inherit', env });
};
run('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown'], crate);
run('wasm-bindgen', ['--target', 'web', '--out-dir', join(here, 'pkg'), '--out-name', 'ew_zen', join(crate, 'target', 'wasm32-unknown-unknown', 'release', 'ew_zen_wasm.wasm')], here);
console.log('ZEN WASM built in libs/runtime/rules/pkg');
