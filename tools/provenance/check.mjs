#!/usr/bin/env node
// Clean-room provenance check (AGENTS.md "Clean-room rules").
//
// Flags any of our source files that share long identical token runs with a reference codebase
// (the reference CRM). Uses winnowed k-gram fingerprints (Schleimer, Wilkerson, Aiken: "Winnowing", 2003, the
// method behind MOSS): comments and whitespace are ignored, identifiers and literals are kept, so
// renaming-free copies and reformatted copies are both caught, while short common idioms are not.
//
// Usage:
//   REFERENCE_SRC=/path/to/reference node tools/provenance/check.mjs [--require]
//   node tools/provenance/check.mjs --self-test
// Without REFERENCE_SRC the check is skipped (exit 0), unless --require is given (CI), then it fails.
// Tunables: PROVENANCE_K (tokens per k-gram, default 40), PROVENANCE_W (winnow window, default 12),
// PROVENANCE_THRESHOLD (matching fingerprints per file to fail, default 3).
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const K = Number(process.env.PROVENANCE_K ?? 40);
const W = Number(process.env.PROVENANCE_W ?? 12);
const THRESHOLD = Number(process.env.PROVENANCE_THRESHOLD ?? 3);
const EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'pkg',
  'target',
  'coverage',
  '.git',
  '.nx',
  'generated',
  '__generated__',
  'fixtures',
]);
const OUR_ROOTS = ['apps', 'libs', 'modules', 'tools', 'templates', 'evals'];
const ALLOWLIST = join(dirname(fileURLToPath(import.meta.url)), 'allowlist.json');

/** Reviewed false positives: file -> most shared fingerprints allowed. More than that fails again. */
function loadAllowlist() {
  try {
    const parsed = JSON.parse(readFileSync(ALLOWLIST, 'utf8'));
    return new Map(parsed.entries.map((e) => [e.file, e.maxMatches]));
  } catch {
    return new Map();
  }
}

/** Tokens without comments or whitespace. Import/export-from lines are boilerplate and dropped. */
export function tokenize(source) {
  const text = source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/^\s*(import|export)\s[^;]*\sfrom\s+['"][^'"]+['"];?\s*$/gm, ' ');
  return (
    text.match(
      /[A-Za-z_$][\w$]*|\d[\w.]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|=>|===|!==|[{}()[\];,.<>+\-*/%=!&|?:^~@#]/g,
    ) ?? []
  );
}

const ids = new Map();
function tokenId(t) {
  let id = ids.get(t);
  if (id === undefined) {
    id = ids.size + 1;
    ids.set(t, id);
  }
  return id;
}

/** Winnowed fingerprints of a token list: a Set of 52-bit integer hashes. */
export function fingerprints(tokens) {
  const out = new Set();
  if (tokens.length < K) return out;
  const seq = tokens.map(tokenId);
  // Two independent rolling hashes, combined into one safe integer.
  const M1 = 67108859; // < 2^26, prime
  const M2 = 67108837;
  const B1 = 1000003;
  const B2 = 999983;
  let p1 = 1;
  let p2 = 1;
  for (let i = 0; i < K - 1; i++) {
    p1 = (p1 * B1) % M1;
    p2 = (p2 * B2) % M2;
  }
  const hashes = [];
  let h1 = 0;
  let h2 = 0;
  for (let i = 0; i < seq.length; i++) {
    if (i >= K) {
      h1 = (((h1 - ((seq[i - K] * p1) % M1)) % M1) + M1) % M1;
      h2 = (((h2 - ((seq[i - K] * p2) % M2)) % M2) + M2) % M2;
    }
    h1 = (h1 * B1 + seq[i]) % M1;
    h2 = (h2 * B2 + seq[i]) % M2;
    if (i >= K - 1) hashes.push(h1 * 67108864 + h2);
  }
  // Winnowing: keep the minimum hash of every window of W consecutive k-gram hashes.
  if (hashes.length <= W) {
    out.add(Math.min(...hashes));
    return out;
  }
  for (let i = 0; i + W <= hashes.length; i++) {
    let min = hashes[i];
    for (let j = i + 1; j < i + W; j++) if (hashes[j] < min) min = hashes[j];
    out.add(min);
  }
  return out;
}

function* files(root) {
  let entries;
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const name of entries) {
    const p = join(root, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name) && !name.startsWith('.')) yield* files(p);
    } else if (EXTS.has(extname(name)) && !name.endsWith('.d.ts') && st.size < 1_000_000) {
      yield p;
    }
  }
}

/** Returns [{ file, matches }] for our files with at least `threshold` shared fingerprints. */
export function compare(ourRoots, referenceRoot, threshold = THRESHOLD) {
  const reference = new Set();
  let refFiles = 0;
  for (const f of files(referenceRoot)) {
    for (const h of fingerprints(tokenize(readFileSync(f, 'utf8')))) reference.add(h);
    refFiles++;
  }
  const hits = [];
  let ourFiles = 0;
  for (const root of ourRoots) {
    for (const f of files(root)) {
      ourFiles++;
      let matches = 0;
      for (const h of fingerprints(tokenize(readFileSync(f, 'utf8')))) if (reference.has(h)) matches++;
      if (matches >= threshold) hits.push({ file: f, matches });
    }
  }
  return { hits, refFiles, ourFiles };
}

function selfTest() {
  const dir = mkdtempSync(join(tmpdir(), 'ew-provenance-'));
  try {
    const ref = join(dir, 'reference');
    const ours = join(dir, 'ours');
    mkdirSync(ref);
    mkdirSync(ours);
    const original = Array.from(
      { length: 30 },
      (_, i) =>
        `export function computeThing${i}(input, options) {\n  const total = input.items.reduce((acc, item) => acc + item.value * ${i}, 0);\n  if (options.strict && total < 0) throw new Error('negative total ${i}');\n  return { total, count: input.items.length, label: options.label ?? 'thing-${i}' };\n}\n`,
    ).join('\n');
    writeFileSync(join(ref, 'source.ts'), original);
    // Copy with different comments and formatting: must be caught.
    writeFileSync(join(ours, 'copied.ts'), '// our file\n' + original.replace(/\n/g, '\n\n').replaceAll('  ', '\t'));
    // Independent code solving a similar problem: must not be caught.
    writeFileSync(
      join(ours, 'independent.ts'),
      Array.from(
        { length: 30 },
        (_, i) => `export const sum${i} = (values: readonly number[]): number => values.filter((v) => v > ${i}).length;\n`,
      ).join(''),
    );
    const { hits } = compare([ours], ref);
    const flagged = new Set(hits.map((h) => relative(ours, h.file)));
    if (!flagged.has('copied.ts')) throw new Error('self-test: a reformatted copy was not detected');
    if (flagged.has('independent.ts')) throw new Error('self-test: independent code was flagged');
    console.log('provenance self-test: ok (copy detected, independent code passed)');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const args = new Set(process.argv.slice(2));
if (args.has('--self-test')) {
  selfTest();
} else {
  const src = process.env.REFERENCE_SRC;
  if (!src) {
    if (args.has('--require')) {
      console.error('provenance: REFERENCE_SRC is required (path to a checkout of the reference codebase)');
      process.exit(1);
    }
    console.log('provenance: skipped (set REFERENCE_SRC to a checkout of the reference codebase to run it; CI always runs it)');
  } else {
    const { hits: raw, refFiles, ourFiles } = compare(OUR_ROOTS, src);
    const allow = loadAllowlist();
    const allowed = raw.filter((h) => (allow.get(h.file.split('\\').join('/')) ?? -1) >= h.matches);
    const hits = raw.filter((h) => !allowed.includes(h));
    for (const h of allowed) console.log(`provenance: allowed by reviewed allowlist: ${h.file} (${h.matches} matches)`);
    if (refFiles === 0) {
      console.error(`provenance: no reference files found under ${src}`);
      process.exit(1);
    }
    if (hits.length > 0) {
      console.error(
        `Provenance check failed: these files share long identical code runs with the reference codebase (k=${K}, threshold ${THRESHOLD}).\n` +
          'Rewrite them from our own specs and reference notes. Never copy code.\n' +
          hits.map((h) => `  - ${h.file}: ${h.matches} matching fingerprints`).join('\n'),
      );
      process.exit(1);
    }
    console.log(`provenance: ok (${ourFiles} of our files vs ${refFiles} reference files, no shared code runs)`);
  }
}
