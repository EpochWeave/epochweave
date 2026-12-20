#!/usr/bin/env node
// Licence gate: every installed npm package and every Rust crate in the engine's dependency tree
// must carry a licence on the allowlist (AGENTS.md).
// Copyleft licences (GPL, AGPL, LGPL, SSPL, EUPL) fail. Reviewed exceptions live in
// tools/scripts/license-exceptions.json with a reason.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ALLOW = new Set([
  'MIT',
  'MIT-0',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'ISC',
  'MPL-2.0',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Unlicense',
  'Python-2.0',
  'PSF-2.0',
  'CC-BY-4.0',
  'Zlib',
  'WTFPL',
]);
const exceptions = existsSync('tools/scripts/license-exceptions.json')
  ? JSON.parse(readFileSync('tools/scripts/license-exceptions.json', 'utf8'))
  : {};

function licenseOf(pkg) {
  const l = pkg.license ?? pkg.licenses;
  if (typeof l === 'string') return l;
  if (Array.isArray(l)) return l.map((x) => (typeof x === 'string' ? x : x.type)).join(' OR ');
  if (l && typeof l === 'object') return l.type;
  return 'UNKNOWN';
}

/** SPDX expression check: OR needs one allowed branch, AND needs all. */
function allowed(expr) {
  const e = expr.replace(/[()]/g, ' ').trim();
  if (/\bOR\b/i.test(e)) return e.split(/\s+OR\s+/i).some(allowed);
  if (/\bAND\b/i.test(e)) return e.split(/\s+AND\s+/i).every(allowed);
  return ALLOW.has(e.replace(/\+$/, ''));
}

const store = join('node_modules', '.pnpm');
const seen = new Map();
for (const entry of readdirSync(store)) {
  const nm = join(store, entry, 'node_modules');
  if (!existsSync(nm)) continue;
  for (const name of readdirSync(nm)) {
    const dirs = name.startsWith('@') ? readdirSync(join(nm, name)).map((n) => `${name}/${n}`) : [name];
    for (const d of dirs) {
      const pj = join(nm, d, 'package.json');
      if (!existsSync(pj)) continue;
      let pkg;
      try {
        pkg = JSON.parse(readFileSync(pj, 'utf8'));
      } catch {
        continue;
      }
      if (!pkg.name || !pkg.version) continue;
      seen.set(`${pkg.name}@${pkg.version}`, licenseOf(pkg));
    }
  }
}
// Rust crates of the logic engine (registry crates only; our own crates are path dependencies).
const cargoManifests = ['libs/kernel/kernel-rs/Cargo.toml'].filter((p) => existsSync(p));
let crates = 0;
for (const manifest of cargoManifests) {
  const env = { ...process.env, PATH: [join(homedir(), '.cargo', 'bin'), process.env.PATH ?? ''].join(process.platform === 'win32' ? ';' : ':') };
  const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--manifest-path', manifest], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  for (const pkg of meta.packages) {
    if (pkg.source === null) continue;
    seen.set(`crate:${pkg.name}@${pkg.version}`, pkg.license ?? 'UNKNOWN');
    crates++;
  }
}

const bad = [...seen].filter(([id, lic]) => !allowed(lic.replace(/\//g, ' OR ')) && !exceptions[id.slice(0, id.lastIndexOf('@'))]);
if (bad.length > 0) {
  console.error(`Licences outside the allowlist (${bad.length}):`);
  for (const [id, lic] of bad.sort()) console.error(`  ${id}: ${lic}`);
  process.exit(1);
}
console.log(`licences: ok (${seen.size - crates} npm packages and ${crates} Rust crates checked)`);
