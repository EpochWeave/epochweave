#!/usr/bin/env node
// Builds the logic engine as WebAssembly into libs/kernel/kernel-rs/pkg/ew-kernel.wasm.
// One artifact runs on servers (Node), in browsers and on devices, so results are identical by
// construction (docs/adr/0009-logic-engine.md).
//   --dev-cli  also builds pkg/ew-engine-dev, a command-line host of the same core for machines
//              where the wasm32 target cannot be installed. Never used in CI or production.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, 'pkg');
mkdirSync(pkg, { recursive: true });

const env = { ...process.env };
env.PATH = [join(homedir(), '.cargo', 'bin'), env.PATH ?? env.Path ?? ''].join(delimiter);
delete env.Path;

function run(cmd, args) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd: here, stdio: 'inherit', env });
}

if (process.argv.includes('--dev-cli')) {
  run('cargo', ['build', '--release', '-p', 'ew-engine-dev']);
  const exe = process.platform === 'win32' ? 'ew-engine-dev.exe' : 'ew-engine-dev';
  copyFileSync(join(here, 'target', 'release', exe), join(pkg, exe));
  console.log(`development host in ${join(pkg, exe)} (set EW_ENGINE_DEV_CLI to use it)`);
} else {
  run('cargo', ['build', '--release', '-p', 'ew-kernel-wasm', '--target', 'wasm32-unknown-unknown']);
  copyFileSync(join(here, 'target', 'wasm32-unknown-unknown', 'release', 'ew_kernel_wasm.wasm'), join(pkg, 'ew-kernel.wasm'));
  console.log(`engine built: ${join(pkg, 'ew-kernel.wasm')}`);
}
