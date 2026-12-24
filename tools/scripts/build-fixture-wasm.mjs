#!/usr/bin/env node
// Assembles modules/fixture-wasm/src/plugin.wat into plugin.wasm and prints its SHA-256 for the
// manifest. The module's test fails if the committed .wasm or checksum drift from the .wat.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import wabtInit from 'wabt';

const dir = new URL('../../modules/fixture-wasm/src/', import.meta.url);
const wabt = await wabtInit();
const m = wabt.parseWat('plugin.wat', readFileSync(new URL('plugin.wat', dir), 'utf8'));
const bytes = Buffer.from(m.toBinary({}).buffer);
m.destroy();
writeFileSync(new URL('plugin.wasm', dir), bytes);
console.log(createHash('sha256').update(bytes).digest('hex'));
