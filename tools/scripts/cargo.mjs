#!/usr/bin/env node
// Runs cargo even when ~/.cargo/bin is not on PATH (rustup installs without modifying PATH).
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

const env = { ...process.env };
const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
env[pathKey] = [join(homedir(), '.cargo', 'bin'), env[pathKey] ?? ''].join(delimiter);
const args = process.argv.slice(2);
const cwdFlag = args.indexOf('--cwd');
let cwd = process.cwd();
if (cwdFlag >= 0) {
  cwd = args[cwdFlag + 1] ?? cwd;
  args.splice(cwdFlag, 2);
}
const r = spawnSync('cargo', args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
