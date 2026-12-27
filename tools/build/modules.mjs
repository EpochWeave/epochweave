#!/usr/bin/env node
// Builds each module in a registry directory to <module>/src/module.mjs, a single JavaScript file
// production servers import without TypeScript (DirectoryModuleSource prefers it). The SDK and
// shared code are bundled in; outside packages stay imports resolved from node_modules.
//   node tools/build/modules.mjs [registry-dir]   (default: modules)
import { build } from 'esbuild';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? 'modules');
let built = 0;
for (const dir of readdirSync(root).sort()) {
  const entry = join(root, dir, 'src', 'module.ts');
  if (!existsSync(entry)) continue;
  await build({
    entryPoints: [entry],
    outfile: join(root, dir, 'src', 'module.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    packages: 'external',
    tsconfig: 'tsconfig.base.json',
    logLevel: 'warning',
  });
  built += 1;
  console.log(`module built: ${dir}/src/module.mjs`);
}
console.log(`${String(built)} modules built in ${root}`);
