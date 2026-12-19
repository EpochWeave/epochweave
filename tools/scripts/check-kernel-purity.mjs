#!/usr/bin/env node
// Gate: the kernel holds generic primitives only (docs/adr/0006). Fails if libs/kernel contains
// statutory, country or product-specific names, or well-known statutory rates and thresholds.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = 'libs/kernel';
const SKIP_DIRS = new Set(['target', 'pkg', 'node_modules']);
const EXT = /\.(rs|ts|json|toml|md|mjs)$/;

// Names that must never appear: statutory schemes, tax authorities, country-specific codes.
const BANNED_WORDS = [
  'paye', 'nssf', 'nhif', 'shif', 'housing levy', 'ahl', 'kra', 'etims', 'itax', 'vat', 'gst',
  'kenya', 'kenyan', 'ksh', 'kes', 'mpesa', 'm-pesa', 'daraja', 'oscu', 'vscu', 'personal relief',
];
// Well-known statutory numbers (basis points or minor units) that would signal hard-coded rules.
const BANNED_NUMBERS = ['1600', '240000', '2400000', '3233300', '720000', '7200000'];

const offences = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p);
      continue;
    }
    if (!EXT.test(name)) continue;
    const text = readFileSync(p, 'utf8');
    const lower = text.toLowerCase();
    for (const w of BANNED_WORDS) {
      const re = new RegExp(`(^|[^a-z])${w.replace(/[-]/g, '\\-')}([^a-z]|$)`, 'm');
      if (re.test(lower)) offences.push(`${relative('.', p)}: contains "${w}"`);
    }
    for (const n of BANNED_NUMBERS) {
      if (new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(text)) offences.push(`${relative('.', p)}: contains statutory-looking number ${n}`);
    }
  }
}
walk(ROOT);
// This script itself lives outside libs/kernel, so its word list does not trip the check.
if (offences.length > 0) {
  console.error('Kernel purity check failed. Move business logic to rules (ZEN) in a module:\n' + offences.map((o) => `  - ${o}`).join('\n'));
  process.exit(1);
}
console.log('kernel purity: ok (no statutory names, rates or thresholds in libs/kernel)');
