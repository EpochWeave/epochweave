#!/usr/bin/env node
// Same output as `nx g @ew/tools:module`, usable without the Nx daemon.
// Usage: node tools/scripts/new-module.mjs <key> "<description>" [official|partner]
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const { moduleFiles } = require('../generators/module/files.cjs');

const [key, description, tier] = process.argv.slice(2);
if (!key) {
  console.error('usage: new-module.mjs <key> "<description>" [official|partner]');
  process.exit(2);
}
const { root, files } = moduleFiles({ key, description: description || 'TODO: describe this module.', ...(tier ? { tier } : {}) });
if (existsSync(join(root, 'project.json'))) {
  console.error(`${root} exists, skipping`);
  process.exit(1);
}
for (const [rel, content] of Object.entries(files)) {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}
console.log(`created ${root}`);
