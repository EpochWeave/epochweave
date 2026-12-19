#!/usr/bin/env node
// Builds the kernel for both targets and copies the artifacts to libs/kernel/kernel-rs/pkg/:
//   pkg/ew-kernel.wasm                      (all platforms, browsers, offline devices)
//   pkg/ew-kernel.<platform>-<arch>.node    (native Node addon for this machine)
// On Windows with the GNU Rust toolchain, N-API symbols are linked through an import library
// generated from node.exe (see docs/adr/0005-rust-kernel-build.md).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, 'pkg');
mkdirSync(pkg, { recursive: true });

const env = { ...process.env };
const cargoBin = join(homedir(), '.cargo', 'bin');
env.PATH = [cargoBin, env.PATH ?? env.Path ?? ''].join(delimiter);
delete env.Path;

function run(cmd, args, extraEnv = {}) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd: here, stdio: 'inherit', env: { ...env, ...extraEnv } });
}

function rustHost() {
  const out = execFileSync('rustc', ['-vV'], { env, encoding: 'utf8' });
  const m = /host: (\S+)/.exec(out);
  return m ? m[1] : '';
}

/** Windows + GNU: make an import library for node.exe so the addon can link N-API symbols. */
function windowsGnuEnv() {
  const llvmMingw = process.env.EW_LLVM_MINGW ?? join(homedir(), '.local', 'llvm-mingw');
  const bin = join(llvmMingw, 'bin');
  if (!existsSync(join(bin, 'llvm-dlltool.exe'))) {
    throw new Error(`llvm-mingw not found at ${llvmMingw}. Install it (Apache-2.0) or set EW_LLVM_MINGW. See libs/kernel/kernel-rs/README.md.`);
  }
  const toolDir = join(here, '..', '..', '..', '.ew', 'toolchain');
  const dlltoolDir = join(toolDir, 'dlltool');
  const libnodeDir = join(toolDir, 'libnode');
  mkdirSync(dlltoolDir, { recursive: true });
  mkdirSync(libnodeDir, { recursive: true });
  // Only dlltool (plus its DLLs) goes on PATH, so Rust keeps using its own self-contained linker.
  for (const f of ['llvm-dlltool.exe', 'libLLVM-23.dll', 'libc++.dll', 'libunwind.dll', 'libffi-8.dll']) {
    const src = join(bin, f);
    if (existsSync(src)) copyFileSync(src, join(dlltoolDir, f === 'llvm-dlltool.exe' ? 'dlltool.exe' : f));
  }
  const def = join(libnodeDir, 'node.def');
  const defText = execFileSync(join(bin, 'gendef.exe'), ['-', process.execPath], { encoding: 'utf8' });
  writeFileSync(def, defText);
  execFileSync(join(bin, 'llvm-dlltool.exe'), ['-m', 'i386:x86-64', '-d', def, '-D', 'node.exe', '-l', join(libnodeDir, 'libnode.dll.a')]);
  // napi's build script checks that libnode.dll exists; symbols resolve via libnode.dll.a -> node.exe.
  writeFileSync(join(libnodeDir, 'libnode.dll'), 'import-library placeholder\n');
  return { PATH: [env.PATH, dlltoolDir].join(delimiter), LIBNODE_PATH: libnodeDir };
}

const skipNative = process.argv.includes('--wasm-only');

run('cargo', ['test', '-p', 'ew-kernel-core', '--quiet']);
run('cargo', ['build', '--release', '-p', 'ew-kernel-wasm', '--target', 'wasm32-unknown-unknown']);
copyFileSync(join(here, 'target', 'wasm32-unknown-unknown', 'release', 'ew_kernel_wasm.wasm'), join(pkg, 'ew-kernel.wasm'));

if (!skipNative) {
  const host = rustHost();
  const extra = process.platform === 'win32' && host.endsWith('windows-gnu') ? windowsGnuEnv() : {};
  run('cargo', ['build', '--release', '-p', 'ew-kernel-node'], extra);
  const lib =
    process.platform === 'win32' ? 'ew_kernel_node.dll' : process.platform === 'darwin' ? 'libew_kernel_node.dylib' : 'libew_kernel_node.so';
  copyFileSync(join(here, 'target', 'release', lib), join(pkg, `ew-kernel.${process.platform}-${process.arch}.node`));
}
console.log(`kernel artifacts in ${pkg}`);
