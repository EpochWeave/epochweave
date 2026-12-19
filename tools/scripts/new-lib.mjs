#!/usr/bin/env node
// Same output as `nx g @ew/tools:lib`, usable without the Nx daemon (bulk scaffolding, CI).
// Usage: node tools/scripts/new-lib.mjs <scope> <name> "<description>" [extraTag,...] [jsdom]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const { libraryFiles } = require('../generators/lib/files.cjs');

const [scope, name, description, extra, env] = process.argv.slice(2);
if (!scope || !name) {
  console.error('usage: new-lib.mjs <scope> <name> "<description>" [extraTags] [jsdom]');
  process.exit(2);
}
const { root, files, importPath } = libraryFiles({
  scope,
  name,
  description: description || 'TODO',
  extraTags: extra ? extra.split(',').filter(Boolean) : [],
  environment: env === 'jsdom' ? 'jsdom' : 'node',
});
if (existsSync(join(root, 'project.json'))) {
  console.error(`${root} exists, skipping`);
  process.exit(0);
}
for (const [rel, content] of Object.entries(files)) {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}
const ts = JSON.parse(readFileSync('tsconfig.base.json', 'utf8'));
ts.compilerOptions.paths[importPath] = [`./${root}/src/index.ts`];
writeFileSync('tsconfig.base.json', JSON.stringify(ts, null, 2) + '\n');
console.log(`created ${root} (${importPath})`);
