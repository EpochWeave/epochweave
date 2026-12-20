#!/usr/bin/env node
// Gate: the logic engine holds no business logic (docs/adr/0009-logic-engine.md).
// 1. Engine source (libs/kernel/**/src) must not name any business concept: methods belong to
//    modules as calculation models, never to the engine.
// 2. Nothing under libs/kernel (fixtures included) may contain statutory scheme names, tax
//    authorities, country codes or well-known statutory numbers.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = 'libs/kernel';
const SKIP_DIRS = new Set(['target', 'pkg', 'node_modules']);
const EXT = /\.(rs|ts|json|toml|md|mjs)$/;

const DOMAIN_WORDS = [
  'tax',
  'taxes',
  'vat',
  'gst',
  'payroll',
  'payslip',
  'salary',
  'wage',
  'wages',
  'employee',
  'employer',
  'invoice',
  'invoices',
  'price',
  'prices',
  'pricing',
  'discount',
  'stock',
  'inventory',
  'fifo',
  'lifo',
  'warehouse',
  'customer',
  'supplier',
  'vendor',
  'ledger',
  'journal',
  'commission',
  'pension',
  'loan',
  'interest',
  'rent',
  'lease',
  'sales',
  'purchase',
];
const STATUTORY_WORDS = [
  'paye',
  'nssf',
  'nhif',
  'shif',
  'housing levy',
  'ahl',
  'kra',
  'etims',
  'itax',
  'kenya',
  'kenyan',
  'ksh',
  'kes',
  'mpesa',
  'm-pesa',
  'daraja',
  'oscu',
  'vscu',
  'personal relief',
];
const STATUTORY_NUMBERS = ['1600', '240000', '2400000', '3233300', '720000', '7200000', '24000', '32333'];

const word = (w) => new RegExp(`(^|[^a-z])${w.replace(/[-]/g, '\\-')}([^a-z]|$)`, 'm');
const offences = [];

function walk(dir, inSrc) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p, inSrc || name === 'src');
      continue;
    }
    if (!EXT.test(name)) continue;
    const text = readFileSync(p, 'utf8');
    const lower = text.toLowerCase();
    const rel = relative('.', p).split(sep).join('/');
    for (const w of STATUTORY_WORDS) if (word(w).test(lower)) offences.push(`${rel}: contains "${w}"`);
    for (const n of STATUTORY_NUMBERS) {
      if (new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(text)) offences.push(`${rel}: contains statutory-looking number ${n}`);
    }
    if (inSrc)
      for (const w of DOMAIN_WORDS) if (word(w).test(lower)) offences.push(`${rel}: engine source names a business concept "${w}"`);
  }
}

walk(ROOT, false);
if (offences.length > 0) {
  console.error(
    'Logic engine purity check failed. Business methods belong in module calculation models:\n' +
      offences.map((o) => `  - ${o}`).join('\n'),
  );
  process.exit(1);
}
console.log('kernel purity: ok (engine source names no business concept; no statutory names or numbers in libs/kernel)');
